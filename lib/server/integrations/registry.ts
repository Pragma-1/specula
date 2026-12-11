import { PICK_MAX, SERVICES, viewOf, type ParamValues, type PickOption, type ServiceData, type ServiceId } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { ARR_ADAPTERS } from "@/lib/server/integrations/arr"
import { DOWNLOAD_ADAPTERS } from "@/lib/server/integrations/downloads"
import { INFRA_ADAPTERS } from "@/lib/server/integrations/infra"
import { MEDIA_ADAPTERS } from "@/lib/server/integrations/media"
import { NETWORK_ADAPTERS } from "@/lib/server/integrations/network"
import { HOME_ADAPTERS } from "@/lib/server/integrations/home"
import { BEYOND_ADAPTERS } from "@/lib/server/integrations/beyond"
import { TAIL_APP_ADAPTERS } from "@/lib/server/integrations/tail-apps"
import { TAIL_MEDIA_ADAPTERS } from "@/lib/server/integrations/tail-media"
import { TAIL_NET_ADAPTERS } from "@/lib/server/integrations/tail-net"
import { MONITOR_ADAPTERS } from "@/lib/server/integrations/monitor"
import { ServiceError } from "@/lib/server/integrations/http"
import type { Adapter, ViewOptions } from "@/lib/server/integrations/types"

export const ADAPTERS: Record<ServiceId, Adapter> = {
  ...DOWNLOAD_ADAPTERS,
  ...ARR_ADAPTERS,
  ...MEDIA_ADAPTERS,
  ...NETWORK_ADAPTERS,
  ...INFRA_ADAPTERS,
  ...HOME_ADAPTERS,
  ...MONITOR_ADAPTERS,
  ...TAIL_MEDIA_ADAPTERS,
  ...TAIL_NET_ADAPTERS,
  ...TAIL_APP_ADAPTERS,
  ...BEYOND_ADAPTERS,
}

/**
 * One fetch per connection, view and size, shared by everyone looking (and by several blocks
 * showing the same thing): the answer is reused for a little less than the view's interval, and
 * a failure for 5 seconds, so a dashboard open in many tabs doesn't multiply the requests.
 */
type Entry = { at: number; ttl: number; data?: ServiceData; error?: Error; pending?: Promise<ServiceData> }
const g = globalThis as unknown as { __speculaServiceCache?: Map<string, Entry> }
const cache = (g.__speculaServiceCache ??= new Map())

export async function viewData(c: Connection, view: string, limit: number, params: ParamValues = {}): Promise<ServiceData> {
  const def = viewOf(c.service, view)
  const fn = ADAPTERS[c.service]?.views[view]
  if (!def || !fn) throw new ServiceError(`${SERVICES[c.service].name} has no view “${view}”.`)
  const key = `${c.id}:${c.rev}:${view}:${def.limit ? limit : 0}:${JSON.stringify(params)}`
  const now = Date.now()
  const hit = cache.get(key)
  if (hit?.pending) return hit.pending
  if (hit && now - hit.at < hit.ttl) {
    if (hit.error) throw hit.error
    return hit.data!
  }
  const pending = fn(c, { limit, params })
    .then((data) => {
      cache.set(key, { at: Date.now(), ttl: Math.max(2000, def.interval * 1000 - 1000), data })
      return data
    })
    .catch((error: Error) => {
      cache.set(key, { at: Date.now(), ttl: 5000, error })
      throw error
    })
  cache.set(key, { at: now, ttl: 0, pending })
  if (cache.size > 2000) for (const [k, v] of cache) if (!v.pending && Date.now() - v.at > 600_000) cache.delete(k)
  return pending
}

/**
 * The possible values of a view parameter marked `pick` (for the settings' picker), bounded and
 * checked against the parameter's own pattern, so the picker never offers what the block refuses.
 */
export async function pickOptions(c: Connection, key: string): Promise<PickOption[]> {
  const def = SERVICES[c.service].views.flatMap((v) => v.params ?? []).find((p) => p.key === key && p.pick && p.list)
  const fn = ADAPTERS[c.service]?.options?.[key]
  if (!def || !fn) throw new ServiceError(`${SERVICES[c.service].name} can't list “${key.slice(0, 40)}”.`, 404)
  const re = new RegExp(`^(?:${def.pattern})$`)
  const seen = new Set<string>()
  const out: PickOption[] = []
  for (const o of await fn(c)) {
    if (out.length >= PICK_MAX) break
    if (!re.test(o.value) || seen.has(o.value)) continue
    seen.add(o.value)
    out.push({ value: o.value, label: o.label.slice(0, 120) || o.value, group: o.group.slice(0, 40), detail: o.detail?.slice(0, 40) })
  }
  return out
}

/** After an action or a change of the connection: the next look fetches anew. */
export function invalidate(connectionId: string) {
  for (const k of cache.keys()) if (k.startsWith(`${connectionId}:`)) cache.delete(k)
}

export async function runAction(c: Connection, view: string, action: string, target: string | undefined, o: ViewOptions, value?: unknown): Promise<string | undefined> {
  const def = ADAPTERS[c.service]?.actions?.[action]
  if (!def || !def.views.includes(view)) throw new ServiceError("That action isn't available here.")
  if (def.target) {
    if (!target || !(def.targetPattern ?? /^[\w.:-]{1,128}$/).test(target)) throw new ServiceError("That item isn't valid.")
  } else if (target) throw new ServiceError("That action takes no item.")
  const v = checkValue(def, value)
  try {
    return (await def.run(c, target, o, v)) || undefined
  } finally {
    invalidate(c.id)
  }
}

/** The value of an action, or a ServiceError: numbers in range, short text without control characters. */
function checkValue(def: { value?: import("@/lib/server/integrations/types").ActionValue }, value: unknown): string | number | undefined {
  if (!def.value) {
    if (value !== undefined && value !== null) throw new ServiceError("That action takes no value.")
    return undefined
  }
  const k = def.value
  if (k.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || value < k.min || value > k.max) throw new ServiceError(`Enter a number from ${k.min} to ${k.max}.`)
    return value
  }
  if (typeof value !== "string") throw new ServiceError("Enter a value.")
  const s = value.trim()
  // eslint-disable-next-line no-control-regex
  if (!s || /[\u0000-\u001f\u007f]/.test(s) || s.length > (k.kind === "text" ? k.max : 200)) throw new ServiceError("That value isn't valid.")
  return s
}

export async function testConnection(c: Connection): Promise<string> {
  invalidate(c.id)
  return ADAPTERS[c.service].test(c)
}

export async function forgetConnection(c: Connection) {
  invalidate(c.id)
  await ADAPTERS[c.service]?.forget?.(c)
}
