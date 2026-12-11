"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { createStore, useStore, type StoreApi } from "zustand"
import { toast } from "sonner"
import type { Block, Board, BreakpointKey, DashboardConfig } from "@/lib/schema"
import { keepEqual } from "@/lib/utils"

// The schema checks a change before it is sent (the server checks it again in any
// case). It is loaded with the first change instead of with the page.
let schema: typeof import("@/lib/schema") | null = null
const loadSchema = () =>
  import("@/lib/schema").then(
    (m) => void (schema = m),
    () => {}, // without it the server's check alone decides
  )

export type AuthInfo = { configured: boolean; authenticated: boolean; disabled: boolean }
export type SaveState = "idle" | "pending" | "saving" | "error"

export type DashboardState = {
  config: DashboardConfig
  rev: number
  auth: AuthInfo
  editing: boolean
  activeBoardId: string
  saveState: SaveState
  saveError: string | null
  authDialog: null | "login" | "setup"
  editingBlockId: string | null
  settingsOpen: boolean
  /** The settings tab to show when the dialog opens. */
  settingsTab: string
  /** Screen size class the board is laid out for right now (picks layout and module zoom). */
  breakpoint: BreakpointKey
  quickLaunch: boolean
  /** Wall-screen mode (?kiosk): no header, no editing. */
  kiosk: boolean
  /** Text quick launch opens with (the key typed to open it). */
  quickLaunchSeed: string
}

type Actions = {
  setActiveBoard: (id: string) => void
  requestEdit: (on: boolean) => void
  setAuth: (auth: AuthInfo) => void
  setAuthDialog: (d: DashboardState["authDialog"]) => void
  openBlockSettings: (id: string | null) => void
  setSettingsOpen: (open: boolean, tab?: string) => void
  setBreakpoint: (bp: BreakpointKey) => void
  setQuickLaunch: (open: boolean, seed?: string) => void
  setKiosk: (on: boolean) => void
  /** Apply a change locally; it is saved to the server a moment later. */
  mutate: (fn: (draft: DashboardConfig) => void) => void
  updateBoard: (boardId: string, fn: (board: Board) => void) => void
  updateBlock: (blockId: string, fn: (block: Block) => void) => void
  replaceConfig: (config: DashboardConfig) => void
  applyRemote: (config: DashboardConfig, rev: number) => void
}

export type DashboardStore = DashboardState & Actions
type Init = Pick<DashboardState, "config" | "rev" | "auth" | "activeBoardId">

function createDashboardStore(init: Init) {
  return createStore<DashboardStore>()((set, get) => ({
    ...init,
    editing: false,
    saveState: "idle",
    saveError: null,
    authDialog: null,
    editingBlockId: null,
    settingsOpen: false,
    settingsTab: "look",
    breakpoint: "lg",
    quickLaunch: false,
    kiosk: false,
    quickLaunchSeed: "",

    setActiveBoard: (id) => {
      set({ activeBoardId: id })
      const url = new URL(window.location.href)
      url.searchParams.set("board", id)
      window.history.replaceState(null, "", url)
    },

    requestEdit: (on) => {
      if (on && get().kiosk) return
      if (!on) {
        void flushSave()
        set({ editing: false, editingBlockId: null })
        return
      }
      const { auth } = get()
      if (auth.authenticated) set({ editing: true })
      else set({ authDialog: auth.configured ? "login" : "setup" })
    },

    setAuth: (auth) => set(auth.authenticated ? { auth } : { auth, editing: false }),
    setAuthDialog: (authDialog) => set({ authDialog }),
    openBlockSettings: (editingBlockId) => set({ editingBlockId }),
    setSettingsOpen: (settingsOpen, tab) => set(settingsOpen ? { settingsOpen, settingsTab: tab ?? "look" } : { settingsOpen }),
    setQuickLaunch: (quickLaunch, seed = "") => set({ quickLaunch, quickLaunchSeed: seed }),
    setKiosk: (kiosk) => set(kiosk ? { kiosk, editing: false } : { kiosk }),
    setBreakpoint: (breakpoint) => {
      if (get().breakpoint !== breakpoint) set({ breakpoint })
    },

    mutate: (fn) => {
      if (!schema) void loadSchema()
      const prev = get().config
      const draft = structuredClone(prev)
      fn(draft)
      set({ config: keepEqual(prev, draft), saveState: "pending" })
      scheduleSave()
    },

    updateBoard: (boardId, fn) =>
      get().mutate((cfg) => {
        const board = cfg.boards.find((b) => b.id === boardId)
        if (board) fn(board)
      }),

    updateBlock: (blockId, fn) =>
      get().mutate((cfg) => {
        for (const board of cfg.boards) {
          const block = board.blocks.find((b) => b.id === blockId)
          if (block) return fn(block)
        }
      }),

    replaceConfig: (config) => {
      const { activeBoardId } = get()
      set({
        config: keepEqual(get().config, config),
        saveState: "pending",
        activeBoardId: config.boards.some((b) => b.id === activeBoardId) ? activeBoardId : config.boards[0].id,
      })
      scheduleSave()
    },

    applyRemote: (config, rev) => {
      const { activeBoardId } = get()
      set({
        config: keepEqual(get().config, config),
        rev,
        activeBoardId: config.boards.some((b) => b.id === activeBoardId) ? activeBoardId : config.boards[0].id,
      })
    },
  }))
}

// ---------------------------------------------------------------------------
// One store per page render (never shared between server requests).

const Ctx = createContext<StoreApi<DashboardStore> | null>(null)
let clientStore: StoreApi<DashboardStore> | null = null

export function DashboardProvider({ init, children }: { init: Init; children: ReactNode }) {
  const [store] = useState(() => createDashboardStore(init))
  if (typeof window !== "undefined") clientStore = store
  useEffect(() => {
    clientStore = store
  }, [store])
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>
}

export function useDashboard<T>(selector: (s: DashboardStore) => T): T {
  const store = useContext(Ctx)
  if (!store) throw new Error("useDashboard must be used inside <DashboardProvider>")
  return useStore(store, selector)
}

export const getDashboard = () => clientStore!.getState()
const setDashboard = (patch: Partial<DashboardState>) => clientStore!.setState(patch)

export const useActiveBoard = () =>
  useDashboard((s) => s.config.boards.find((b) => b.id === s.activeBoardId) ?? s.config.boards[0])

// ---------------------------------------------------------------------------
// Autosave

let timer: ReturnType<typeof setTimeout> | null = null
let inflight: Promise<void> | null = null
let dirtyWhileSaving = false

function scheduleSave() {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void flushSave(), 450)
}

export async function flushSave(keepalive = false): Promise<void> {
  if (!clientStore) return
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  const { saveState } = getDashboard()
  if (saveState !== "pending" && saveState !== "error") return
  if (inflight) {
    dirtyWhileSaving = true
    return inflight
  }

  const { config, rev } = getDashboard()
  // Not waited for (that would let a second save start alongside this one): if the
  // schema isn't loaded yet, the server's check alone decides.
  const check = schema?.configSchema.safeParse(config)
  if (check && !check.success) {
    const issue = check.error.issues[0]
    setDashboard({ saveState: "error", saveError: `${issue.message} (${issue.path.join(" › ")})` })
    return
  }

  inflight = (async () => {
    setDashboard({ saveState: "saving", saveError: null })
    try {
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ baseRev: rev, config }),
        keepalive,
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok) {
        setDashboard({ rev: body.rev, saveState: dirtyWhileSaving ? "pending" : "idle" })
      } else if (res.status === 409) {
        dirtyWhileSaving = false
        getDashboard().applyRemote(body.config, body.rev)
        setDashboard({ saveState: "idle" })
        toast("Someone else changed the dashboard", {
          description: "You're now seeing their version. Make your last change again if it's missing.",
        })
      } else if (res.status === 401) {
        setDashboard({ saveState: "error", saveError: "Signed out" })
        getDashboard().setAuth({ ...getDashboard().auth, authenticated: false })
        toast.error("You've been signed out", { description: "Sign in again to keep editing. Your changes are still in this tab." })
      } else {
        const detail = Array.isArray(body.issues) ? body.issues.join("; ") : body.error
        setDashboard({ saveState: "error", saveError: detail ?? `Server answered ${res.status}` })
      }
    } catch {
      setDashboard({ saveState: "error", saveError: "Server not reachable. Retrying…" })
    } finally {
      inflight = null
      if (dirtyWhileSaving) {
        dirtyWhileSaving = false
        scheduleSave()
      }
    }
  })()
  return inflight
}
