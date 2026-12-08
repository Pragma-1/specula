"use client"

import { createContext, useContext, useEffect } from "react"
import { create } from "zustand"
import type { App } from "@/lib/schema"

export type StatusResult = { ok: boolean; code?: number; ms?: number; error?: string; checkedAt: number }

export const useStatusStore = create<{ results: Record<string, StatusResult> }>()(() => ({ results: {} }))

/**
 * The last results the server knew when it rendered the page, so the dots show on the first
 * paint. A context and not the store: the store is a module shared by every request on the server.
 */
export const StatusSeed = createContext<Record<string, StatusResult>>({})

export const useAppStatus = (id: string) => {
  const seed = useContext(StatusSeed)
  return useStatusStore((s) => s.results[id]) ?? seed[id]
}

/** Reads the server's event stream (see app/api/status) and applies every result as it arrives. */
async function readStatus(ids: string, signal: AbortSignal) {
  const res = await fetch(`/api/status?ids=${encodeURIComponent(ids)}`, { cache: "no-store", signal })
  if (!res.ok || !res.body) return
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += value
    let end: number
    while ((end = buf.indexOf("\n\n")) >= 0) {
      const event = buf.slice(0, end)
      buf = buf.slice(end + 2)
      const data = event
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("")
      if (!data) continue
      try {
        const results = JSON.parse(data) as Record<string, StatusResult>
        if (Object.keys(results).length) useStatusStore.setState((s) => ({ results: { ...s.results, ...results } }))
      } catch {}
    }
    // Answers are small; anything this large isn't one.
    if (buf.length > 1_000_000) break
  }
}

/** One poller for every visible app; the server probes on our behalf. */
export function useStatusPolling(apps: App[], intervalSec: number) {
  const ids = apps
    .filter((a) => a.statusCheck && (a.statusUrl || /^https?:\/\//i.test(a.url)))
    .map((a) => a.id)
    .sort()
    .join(",")

  useEffect(() => {
    if (!ids) return
    const ctrl = new AbortController()
    let running = false
    const run = async () => {
      if (document.hidden || running) return
      running = true
      try {
        await readStatus(ids, ctrl.signal)
      } catch {
      } finally {
        running = false
      }
    }
    void run()
    const t = setInterval(run, intervalSec * 1000)
    const onVisible = () => !document.hidden && void run()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      ctrl.abort()
      clearInterval(t)
      document.removeEventListener("visibilitychange", onVisible)
    }
    // Re-run when the set of checked apps or their URLs change.
  }, [ids, intervalSec, apps.map((a) => `${a.id}${a.url}${a.statusUrl}${a.insecureTls}`).join("|")])
}
