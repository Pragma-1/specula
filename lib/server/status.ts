import { Agent, fetch as ufetch } from "undici"
import type { App } from "@/lib/schema"

export type StatusResult = { ok: boolean; code?: number; ms?: number; error?: string; checkedAt: number }

// A service on the LAN answers in milliseconds; one that doesn't connect within 3 s or answer
// within 5 s counts as down. (Before, a single hung app held every dot back for up to 8 s.)
const CONNECT_MS = 3000
const DEADLINE_MS = 5000
const strict = new Agent({ connect: { timeout: CONNECT_MS } })
const lenient = new Agent({ connect: { timeout: CONNECT_MS, rejectUnauthorized: false } })

/** A result this young is used as it is; an older one is shown until the new check is done. */
const FRESH_MS = 10_000
/** Older results are forgotten (a dot then waits for its check again). */
const KEEP_MS = 5 * 60_000

type Entry = { result?: StatusResult; pending?: Promise<StatusResult> }
// Keyed by what is checked (address and TLS setting), so two apps on the same address share one check.
const g = globalThis as unknown as { __speculaStatus2?: Map<string, Entry> }
const cache = (g.__speculaStatus2 ??= new Map())

async function probe(url: string, insecure: boolean): Promise<StatusResult> {
  const started = performance.now()
  const dispatcher = insecure ? lenient : strict
  // One deadline for the whole check, the GET retry included.
  const signal = AbortSignal.timeout(DEADLINE_MS)
  const attempt = async (method: "HEAD" | "GET") => {
    const res = await ufetch(url, {
      method,
      redirect: "manual",
      dispatcher,
      signal,
      headers: { "user-agent": "Specula status check" },
    })
    await res.body?.cancel().catch(() => {})
    return res.status
  }
  try {
    let code = await attempt("HEAD")
    if (code === 405 || code === 501) code = await attempt("GET")
    // Anything below 500 means the service answered (401/403 login walls count as up).
    return { ok: code < 500, code, ms: Math.round(performance.now() - started), checkedAt: Date.now() }
  } catch (err) {
    const e = err as Error & { cause?: { code?: string; message?: string } }
    const timedOut = e.name === "TimeoutError" || e.name === "AbortError" || e.cause?.code === "UND_ERR_CONNECT_TIMEOUT"
    const reason = timedOut ? "Timed out" : e.cause?.code || e.cause?.message || e.message
    return { ok: false, error: reason, checkedAt: Date.now() }
  }
}

function target(app: App): { key: string; url: string } | null {
  const url = (app.statusUrl || app.url).trim()
  if (!/^https?:\/\//i.test(url)) return null
  return { key: `${app.insecureTls ? "1" : "0"}|${url}`, url }
}

function prune() {
  if (cache.size <= 2000) return
  const now = Date.now()
  for (const [k, v] of cache) if (!v.pending && (!v.result || now - v.result.checkedAt > KEEP_MS)) cache.delete(k)
}

/** The last result for this app, if there is one from the last few minutes. Never starts a check. */
export function lastStatus(app: App): StatusResult | undefined {
  const t = target(app)
  if (!t) return undefined
  const r = cache.get(t.key)?.result
  return r && Date.now() - r.checkedAt < KEEP_MS ? r : undefined
}

/** True when the last result is recent enough that no new check is needed. */
export function isFresh(app: App): boolean {
  const r = lastStatus(app)
  return !!r && Date.now() - r.checkedAt < FRESH_MS
}

/** A current result: the cached one while fresh, otherwise a check (shared with anyone asking meanwhile). */
export function checkApp(app: App): Promise<StatusResult> {
  const t = target(app)
  if (!t) return Promise.resolve({ ok: false, error: "Only http(s) links can be checked", checkedAt: Date.now() })
  const entry = cache.get(t.key) ?? {}
  if (entry.result && Date.now() - entry.result.checkedAt < FRESH_MS) return Promise.resolve(entry.result)
  if (entry.pending) return entry.pending
  const pending = probe(t.url, app.insecureTls).then((result) => {
    cache.set(t.key, { result })
    return result
  })
  cache.set(t.key, { result: entry.result, pending })
  prune()
  return pending
}

/** What visitors may see of a result: up/down and timing, not network details. */
export function publicStatus(r: StatusResult): StatusResult {
  return { ok: r.ok, code: r.code, ms: r.ms, checkedAt: r.checkedAt }
}
