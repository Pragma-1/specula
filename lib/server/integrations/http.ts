import { Agent, fetch as ufetch, type Response as UResponse } from "undici"
import type { Connection } from "@/lib/server/secrets"
import { readLimited } from "@/lib/server/http"

/**
 * The one way adapters talk to a service. It
 *  - only ever requests paths below the connection's address,
 *  - never follows a redirect (credentials must not travel to another address),
 *  - gives up after 10 s and reads at most a few MB,
 *  - turns failures into short messages that contain neither the address nor a key.
 */

const strict = new Agent({ connect: { timeout: 5000 }, headersTimeout: 10_000, bodyTimeout: 10_000 })
const lenient = new Agent({ connect: { timeout: 5000, rejectUnauthorized: false }, headersTimeout: 10_000, bodyTimeout: 10_000 })
export const dispatcherFor = (c: Pick<Connection, "insecureTls">) => (c.insecureTls ? lenient : strict)

/** A failure to show: `status` is the upstream HTTP status, if there was one. */
export class ServiceError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message)
  }
}

export function baseUrl(c: Pick<Connection, "url">): URL {
  let u: URL
  try {
    u = new URL(c.url.trim())
  } catch {
    throw new ServiceError("The address isn't valid.")
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ServiceError("The address must start with http:// or https://.")
  if (u.username || u.password) throw new ServiceError("Put the login in the fields, not in the address.")
  u.search = ""
  u.hash = ""
  u.pathname = u.pathname.replace(/\/+$/, "")
  return u
}

/** The connection's address plus a fixed path (and a query), staying on that host. */
export function urlFor(c: Pick<Connection, "url">, path: string, query?: Record<string, string | number | boolean | undefined>): URL {
  const base = baseUrl(c)
  const u = new URL(base.toString())
  // A URL's path is never empty ("/" at least): drop that slash, or every path would start with "//".
  const prefix = base.pathname.replace(/\/+$/, "")
  u.pathname = (prefix + (!path ? "" : path.startsWith("/") ? path : `/${path}`)) || "/"
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) u.searchParams.set(k, String(v))
  if (u.origin !== base.origin) throw new ServiceError("The address isn't valid.")
  return u
}

export type RequestInit = {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH"
  query?: Record<string, string | number | boolean | undefined>
  headers?: Record<string, string>
  /** Sent as JSON. */
  json?: unknown
  /** Sent as application/x-www-form-urlencoded. */
  form?: Record<string, string>
  maxBytes?: number
  timeoutMs?: number
}

export type Reply = { status: number; headers: Headers; body: Buffer; text: () => string; json: <T = unknown>() => T }

function describe(err: unknown): ServiceError {
  if (err instanceof ServiceError) return err
  const e = err as Error & { cause?: { code?: string; message?: string } }
  const code = e.cause?.code ?? (e as { code?: string }).code ?? ""
  if (e.name === "TimeoutError" || e.name === "AbortError" || code === "UND_ERR_CONNECT_TIMEOUT" || code.startsWith("UND_ERR_HEADERS_TIMEOUT") || code === "UND_ERR_BODY_TIMEOUT")
    return new ServiceError("No answer within 10 seconds.")
  if (code === "ECONNREFUSED") return new ServiceError("Connection refused: is the service running on that port?")
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return new ServiceError("The host name can't be resolved from the Specula server.")
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return new ServiceError("The host isn't reachable from the Specula server.")
  if (code === "ECONNRESET" || code === "UND_ERR_SOCKET") return new ServiceError("The connection was dropped. Does the address use the right scheme (http or https)?")
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/i.test(code))
    return new ServiceError("The certificate isn't trusted. Turn on “Accept self-signed certificates” if the service uses its own.")
  if (code === "ERR_SSL_WRONG_VERSION_NUMBER" || /wrong version number/i.test(e.cause?.message ?? ""))
    return new ServiceError("That port doesn't speak https. Try http://.")
  if (/larger than/.test(e.message)) return new ServiceError("The answer was too large.")
  return new ServiceError("The request failed.")
}

export async function request(c: Connection, path: string, init: RequestInit = {}): Promise<Reply> {
  const url = urlFor(c, path, init.query)
  const headers: Record<string, string> = { "user-agent": "Specula", accept: "application/json", ...(init.headers ?? {}) }
  let body: string | undefined
  if (init.json !== undefined) {
    body = JSON.stringify(init.json)
    headers["content-type"] = "application/json"
  } else if (init.form) {
    body = new URLSearchParams(init.form).toString()
    headers["content-type"] = "application/x-www-form-urlencoded"
  }
  let res: UResponse
  try {
    res = await ufetch(url, {
      method: init.method ?? (body !== undefined ? "POST" : "GET"),
      headers,
      body,
      redirect: "manual",
      dispatcher: dispatcherFor(c),
      signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
    })
  } catch (err) {
    throw describe(err)
  }
  // 304 is no redirect: Docker answers it to "start" a container that already runs.
  if (res.status >= 300 && res.status < 400 && res.status !== 304) {
    await res.body?.cancel().catch(() => {})
    let where = ""
    try {
      const loc = new URL(res.headers.get("location") ?? "", url)
      where = loc.origin === url.origin ? ` to ${loc.pathname}` : ` to ${loc.origin}`
    } catch {}
    throw new ServiceError(`The service redirected${where}. Enter the address it redirects to (often https://, or with a path).`, res.status)
  }
  let buf: Buffer
  try {
    buf = await readLimited(res as unknown as { body: AsyncIterable<Uint8Array> | null }, init.maxBytes ?? 8 * 1024 * 1024)
  } catch (err) {
    throw describe(err)
  }
  return {
    status: res.status,
    headers: res.headers as unknown as Headers,
    body: buf,
    text: () => buf.toString("utf8"),
    json: <T,>() => {
      try {
        return JSON.parse(buf.toString("utf8")) as T
      } catch {
        throw new ServiceError("The answer wasn't JSON. Is this the right address and service?", res.status)
      }
    },
  }
}

/** Throws the usual messages for a non-2xx answer. */
export function expectOk(r: Reply, what = "The service"): Reply {
  if (r.status >= 200 && r.status < 300) return r
  if (r.status === 401) throw new ServiceError(`${what} refused the credentials.`, 401)
  if (r.status === 403) throw new ServiceError(`${what} denied access. Check the credentials and their rights.`, 403)
  if (r.status === 404) throw new ServiceError(`${what} has no such API at this address. Is it the right service and version?`, 404)
  throw new ServiceError(`${what} answered HTTP ${r.status}.`, r.status)
}

export const getJson = async <T,>(c: Connection, path: string, init: RequestInit = {}, what?: string): Promise<T> =>
  expectOk(await request(c, path, init), what).json<T>()

export const basicAuth = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}`

/** The value of one cookie from a response's Set-Cookie headers. */
export function cookieFrom(h: Headers, name: string): string | null {
  const all = (h as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [h.get("set-cookie") ?? ""]
  for (const line of all) {
    const m = new RegExp(`(?:^|,\\s*)${name}=([^;]+)`).exec(line)
    if (m) return m[1]
  }
  return null
}

// --- small helpers for adapters ---------------------------------------------------------------

export const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : d)
export const str = (v: unknown, max = 300): string => (typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : "")
export const arr = <T = Record<string, unknown>,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const pct = (part: number, whole: number) => (whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0)
export const iso = (v: unknown): string | undefined => {
  if (typeof v !== "string" && typeof v !== "number") return undefined
  const d = new Date(typeof v === "number" && v < 1e12 ? v * 1000 : v)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}
