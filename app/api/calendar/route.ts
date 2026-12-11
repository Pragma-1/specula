import type { NextRequest } from "next/server"
import { CALENDAR_SERVICES, type CalEvent } from "@/lib/integrations/catalog"
import { findBlock } from "@/lib/schema"
import { canEdit, canView } from "@/lib/server/auth"
import { fetchError, fetchText } from "@/lib/server/fetch-text"
import { fail, json } from "@/lib/server/http"
import { expand, parseIcal } from "@/lib/server/ical"
import { arrEvents } from "@/lib/server/integrations/arr"
import { ServiceError } from "@/lib/server/integrations/http"
import { getConnection } from "@/lib/server/secrets"
import { getConfig } from "@/lib/server/store"

export const dynamic = "force-dynamic"

type Cached<T> = { at: number; ttl: number; value: Promise<T> }
const g = globalThis as unknown as { __speculaCal?: Map<string, Cached<unknown>> }
const cache = (g.__speculaCal ??= new Map())

/** Shared and short-lived: many viewers, one fetch; a failure is kept for a minute. */
function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key) as Cached<T> | undefined
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value
  const entry: Cached<T> = { at: Date.now(), ttl, value: fn() }
  entry.value.catch(() => void (entry.ttl = 60_000))
  cache.set(key, entry)
  if (cache.size > 300) for (const [k, v] of cache) if (Date.now() - v.at > v.ttl) cache.delete(k)
  return entry.value
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

async function feed(url: string) {
  const text = await fetchText(url.replace(/^webcal:/i, "https:"), "text/calendar, text/plain;q=0.5")
  const name = /^X-WR-CALNAME:(.*)$/m.exec(text)?.[1]?.trim().slice(0, 60)
  return { name, events: parseIcal(text) }
}

/** ?block=&from=YYYY-MM-DD&to=YYYY-MM-DD (at most 50 days): the entries of a calendar block. */
export async function GET(req: NextRequest) {
  if (!(await canView(req))) return fail(401, "Sign in to view this dashboard")
  const q = req.nextUrl.searchParams
  const from = q.get("from") ?? ""
  const to = q.get("to") ?? ""
  if (!DAY.test(from) || !DAY.test(to)) return fail(400, "Bad range")
  const fromMs = Date.parse(`${from}T00:00:00Z`)
  const toMs = Date.parse(`${to}T00:00:00Z`) + 86_400_000
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs || toMs - fromMs > 50 * 86_400_000) return fail(400, "Bad range")
  // One whole month, within three years of now: the only ranges the block asks for, so that nobody
  // can make the server fetch from the services for countless different ranges.
  const f = new Date(fromMs)
  const lastDay = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
  if (f.getUTCDate() !== 1 || to !== lastDay || Math.abs(fromMs - Date.now()) > 3 * 366 * 86_400_000) return fail(400, "Bad range")
  const { config } = await getConfig()
  const block = findBlock(config, q.get("block") ?? "")
  if (block?.type !== "calendar") return fail(404, "Block not found")
  const admin = await canEdit(req)
  if (!admin && !block.props.allowVisitors) return json({ events: [], hidden: true })

  const events: CalEvent[] = []
  const errors: string[] = []
  // A little extra on both sides: time zones of the viewers move entries by up to a day.
  const lo = fromMs - 86_400_000
  const hi = toMs + 86_400_000
  await Promise.all([
    ...block.props.connections.map(async (id) => {
      const c = await getConnection(id)
      if (!c || !CALENDAR_SERVICES.includes(c.service)) return void errors.push("A connection of this calendar was removed.")
      try {
        events.push(...(await cached(`arr:${c.id}:${c.rev}:${lo}:${hi}`, 300_000, () => arrEvents(c, lo, hi))))
      } catch (err) {
        errors.push(`${c.name}: ${err instanceof ServiceError ? err.message : "the request failed."}`)
      }
    }),
    ...block.props.feeds.filter(Boolean).map(async (url, i) => {
      try {
        const f = await cached(`ics:${url}`, 900_000, () => feed(url))
        const source = f.name || (() => {
          try {
            return new URL(url).hostname
          } catch {
            return `Calendar ${i + 1}`
          }
        })()
        for (const e of expand(f.events, lo, hi))
          events.push(
            e.allDay
              ? { day: dayOf(e.start), end: dayOf(Math.max(e.start + 86_400_000, e.end)), title: e.title, detail: e.location || undefined, source }
              : { start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString(), title: e.title, detail: e.location || undefined, source },
          )
      } catch (err) {
        errors.push(`Calendar ${i + 1}: ${fetchError(err)}`)
      }
    }),
  ])
  events.sort((a, b) => (a.day ?? a.start!).localeCompare(b.day ?? b.start!))
  return json({ events: events.slice(0, 3000), errors: admin ? errors : [] })
}
