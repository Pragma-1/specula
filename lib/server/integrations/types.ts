import type { ParamValues, PickOption, ServiceData } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { ServiceError } from "@/lib/server/integrations/http"

/** `params` were checked against the view's patterns (see parseParams). */
export type ViewOptions = { limit: number; params: ParamValues }

/** One value / the list of a view's setting. */
export const param = (o: ViewOptions, key: string): string => (typeof o.params[key] === "string" ? (o.params[key] as string) : "")
export const paramList = (o: ViewOptions, key: string): string[] => (Array.isArray(o.params[key]) ? (o.params[key] as string[]) : [])

/**
 * What a block may trigger. `target` is the id of the item (a torrent hash, a request number…),
 * checked against `targetPattern` before anything is sent; global actions have none.
 * `run` may return a short message for the person who clicked.
 */
/** The kind of value an action takes; the exact bounds are checked again in `run`. */
export type ActionValue = { kind: "number"; min: number; max: number } | { kind: "text"; max: number } | { kind: "choice" }

export type ActionDef = {
  views: string[]
  target: boolean
  targetPattern?: RegExp
  value?: ActionValue
  run: (c: Connection, target: string | undefined, o: ViewOptions, value?: string | number) => Promise<string | void>
}

export type Adapter = {
  /** Checks the address and credentials; returns what was found (e.g. "qBittorrent v5.1.2"). */
  test: (c: Connection) => Promise<string>
  views: Record<string, (c: Connection, o: ViewOptions) => Promise<ServiceData>>
  actions?: Record<string, ActionDef>
  /** The possible values of a parameter with `pick` (Home Assistant's entities), by its key. */
  options?: Record<string, (c: Connection) => Promise<PickOption[]>>
  /** Called when a connection is changed or removed (end sessions on the service). */
  forget?: (c: Connection) => Promise<void> | void
}

/** Speed in bytes per second, as people read it. */
export const speed = (bps: number) => {
  if (!Number.isFinite(bps) || bps <= 0) return "0 B/s"
  const units = ["B/s", "KB/s", "MB/s", "GB/s"]
  const i = Math.min(Math.floor(Math.log(bps) / Math.log(1024)), units.length - 1)
  return `${(bps / 1024 ** i).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`
}

export const eta = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= 8640000) return ""
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `${d}d ${h}h left`
  if (h > 0) return `${h}h ${m}m left`
  if (m > 0) return `${m}m left`
  return `${Math.max(1, Math.round(seconds))}s left`
}

/** Per-connection memory (sessions, version) that is dropped when the connection changes. */
export function sessionStore<T>() {
  const map = new Map<string, { rev: number; value: T }>()
  return {
    get(c: Connection): T | undefined {
      const e = map.get(c.id)
      return e && e.rev === c.rev ? e.value : undefined
    },
    set(c: Connection, value: T) {
      map.set(c.id, { rev: c.rev, value })
    },
    drop(c: Connection) {
      map.delete(c.id)
    },
  }
}

/**
 * After a failed login, wait before trying again: qBittorrent bans an address after a few
 * wrong passwords, and Pi-hole limits sessions. The error is repeated meanwhile.
 */
export function loginGuard() {
  const failed = new Map<string, { rev: number; until: number; message: string }>()
  return {
    check(c: Connection) {
      const f = failed.get(c.id)
      if (f && f.rev === c.rev && Date.now() < f.until) throw new ServiceError(`${f.message} (Specula waits a minute before trying again.)`)
    },
    fail(c: Connection, message: string) {
      failed.set(c.id, { rev: c.rev, until: Date.now() + 60_000, message })
    },
    ok(c: Connection) {
      failed.delete(c.id)
    },
  }
}

/**
 * One login per connection at a time: requests that run in parallel (and all find the session
 * expired) wait for the same login instead of each starting their own.
 */
export function singleFlight<T>() {
  const running = new Map<string, Promise<T>>()
  return (c: Connection, fn: () => Promise<T>): Promise<T> => {
    const key = `${c.id}:${c.rev}`
    const hit = running.get(key)
    if (hit) return hit
    const p = fn().finally(() => running.delete(key))
    running.set(key, p)
    return p
  }
}

/** Downloads: active ones first, then waiting, then finished. */
export const DOWNLOAD_ORDER: Record<string, number> = { busy: 0, warn: 1, down: 1, idle: 2, ok: 3 }

/** Runs `fn` over `items`, at most `n` at a time, keeping the order. */
export async function mapLimit<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker))
  return out
}
