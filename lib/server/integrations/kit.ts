import type { Item, ServiceData, Stat, Tone } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { ServiceError, expectOk, obj, request, str, type RequestInit } from "@/lib/server/integrations/http"
import type { ViewOptions } from "@/lib/server/integrations/types"

/** Small helpers shared by the many simple adapters. */

export const bearer = (c: Connection): Record<string, string> => ({ authorization: `Bearer ${c.apiKey.trim()}` })
export const header = (name: string) => (c: Connection): Record<string, string> => (c.apiKey.trim() ? { [name]: c.apiKey.trim() } : {})

/** A list view: sorted problems first (if `order`), cut to the block's number, with what's left over. */
export function listData(items: Item[], o: ViewOptions, stats: Stat[] = [], empty = "Nothing here.", order = false): ServiceData {
  const rank: Record<Tone, number> = { down: 0, warn: 1, busy: 2, idle: 3, ok: 4 }
  const sorted = order ? [...items].sort((a, b) => rank[a.tone ?? "idle"] - rank[b.tone ?? "idle"]) : items
  return { stats, items: sorted.slice(0, o.limit), more: Math.max(0, sorted.length - o.limit), empty }
}

/** JSON from a path, with a clear message for refused credentials. */
export async function getObj(c: Connection, path: string, init: RequestInit, app: string): Promise<Record<string, unknown>> {
  const r = await request(c, path, init)
  if (r.status === 401 || r.status === 403) throw new ServiceError(`${app} refused the credentials.`, r.status)
  return obj(expectOk(r, app).json())
}

/** Any JSON (array or object) from a path. */
export async function getAny(c: Connection, path: string, init: RequestInit, app: string): Promise<unknown> {
  const r = await request(c, path, init)
  if (r.status === 401 || r.status === 403) throw new ServiceError(`${app} refused the credentials.`, r.status)
  return expectOk(r, app).json()
}

export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** A finite number from strings like "13.5 ms" or "0.0 %". */
export const leadNum = (v: unknown) => {
  const m = /-?\d+(\.\d+)?/.exec(str(v, 40))
  return m ? Number(m[0]) : NaN
}
