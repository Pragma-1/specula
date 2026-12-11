/**
 * A small iCalendar (RFC 5545) reader: single and recurring events (DAILY, WEEKLY, MONTHLY,
 * YEARLY with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY), EXDATE, moved instances
 * (RECURRENCE-ID) and cancelled events. Times in a TZID are converted with the IANA database;
 * the common Windows zone names that Outlook writes are mapped.
 */

export type IcalEvent = { uid: string; title: string; location: string; allDay: boolean; start: number; end: number }

type Stamp = { y: number; m: number; d: number; h: number; mi: number; s: number; allDay: boolean; tz: string | null; utc: boolean }
type RawEvent = { uid: string; title: string; location: string; start: Stamp; end?: Stamp; duration?: number; rrule?: Record<string, string>; exdates: number[]; recurrenceId?: number; cancelled: boolean }

const WINDOWS_ZONES: Record<string, string> = {
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "Romance Standard Time": "Europe/Paris",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "Tokyo Standard Time": "Asia/Tokyo",
  "China Standard Time": "Asia/Shanghai",
  "India Standard Time": "Asia/Kolkata",
  "AUS Eastern Standard Time": "Australia/Sydney",
  UTC: "UTC",
  "Coordinated Universal Time": "UTC",
}

const zoneCache = new Map<string, string | null>()
/** An IANA zone name for a TZID, or null if it's unknown (then the time counts as UTC). */
function zone(tzid: string): string | null {
  if (zoneCache.has(tzid)) return zoneCache.get(tzid)!
  const name = WINDOWS_ZONES[tzid] ?? tzid.replace(/^"|"$/g, "").replace(/^\/+/, "").replace(/^(?:[\w.-]+\.(?:com|org)\/[^/]+\/)+/, "")
  let ok: string | null = null
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name })
    ok = name
  } catch {}
  if (zoneCache.size < 200) zoneCache.set(tzid, ok)
  return ok
}

/** Offset of a zone from UTC at an instant, in ms. */
function offset(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - Math.floor(ms / 1000) * 1000
}

/** A wall-clock time in a zone as a UTC instant (DST-aware: tried twice). */
function wallToUtc(y: number, m: number, d: number, h: number, mi: number, s: number, tz: string | null): number {
  const guess = Date.UTC(y, m - 1, d, h, mi, s)
  if (!tz) return guess
  let t = guess - offset(guess, tz)
  t = guess - offset(t, tz)
  return t
}

const instant = (st: Stamp): number => (st.allDay || st.utc ? Date.UTC(st.y, st.m - 1, st.d, st.h, st.mi, st.s) : wallToUtc(st.y, st.m, st.d, st.h, st.mi, st.s, st.tz ? zone(st.tz) : null))

function parseStamp(value: string, params: Record<string, string>): Stamp | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim())
  if (!m) return null
  const allDay = params.VALUE === "DATE" || m[4] === undefined
  const st: Stamp = { y: +m[1], m: +m[2], d: +m[3], h: allDay ? 0 : +m[4], mi: allDay ? 0 : +m[5], s: allDay ? 0 : +m[6], allDay, tz: params.TZID ?? null, utc: m[7] === "Z" }
  if (st.m < 1 || st.m > 12 || st.d < 1 || st.d > 31 || st.h > 23 || st.mi > 59 || st.s > 60) return null
  return st
}

function parseDuration(v: string): number | undefined {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim())
  if (!m) return undefined
  const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 86400 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000
  return m[1] === "-" ? -ms : ms
}

const unescape = (s: string) => s.replace(/\\[nN]/g, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim()

/** Reads the VEVENTs of a calendar file (at most 5000). */
export function parseIcal(text: string): RawEvent[] {
  const lines = text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/)
  if (!lines.some((l) => l.trim() === "BEGIN:VCALENDAR")) throw new Error("Not an iCalendar file")
  const out: RawEvent[] = []
  let ev: Partial<RawEvent> & { exdates?: number[] } | null = null
  let depth = 0
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      ev = { exdates: [], cancelled: false, title: "", location: "", uid: "" }
      depth = 0
      continue
    }
    if (!ev) continue
    if (line.startsWith("BEGIN:")) depth++
    else if (line.startsWith("END:") && line !== "END:VEVENT") depth--
    if (depth > 0) continue // VALARM and the like
    if (line === "END:VEVENT") {
      if (ev.start) out.push(ev as RawEvent)
      ev = null
      if (out.length >= 5000) break
      continue
    }
    const colon = line.indexOf(":")
    if (colon < 0) continue
    const [name, ...paramParts] = line.slice(0, colon).split(";")
    const value = line.slice(colon + 1)
    const params: Record<string, string> = {}
    for (const p of paramParts) {
      const eq = p.indexOf("=")
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "")
    }
    switch (name.toUpperCase()) {
      case "UID":
        ev.uid = value.slice(0, 300)
        break
      case "SUMMARY":
        ev.title = unescape(value).slice(0, 200)
        break
      case "LOCATION":
        ev.location = unescape(value).slice(0, 200)
        break
      case "STATUS":
        ev.cancelled = value.trim().toUpperCase() === "CANCELLED"
        break
      case "DTSTART":
        ev.start = parseStamp(value, params) ?? undefined
        break
      case "DTEND":
        ev.end = parseStamp(value, params) ?? undefined
        break
      case "DURATION":
        ev.duration = parseDuration(value)
        break
      case "RRULE":
        ev.rrule = Object.fromEntries(value.split(";").map((kv) => kv.split("=")).filter((kv) => kv.length === 2).map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]))
        break
      case "EXDATE":
        for (const v of value.split(",").slice(0, 500)) {
          const st = parseStamp(v, params)
          if (st) ev.exdates!.push(instant(st))
        }
        break
      case "RECURRENCE-ID": {
        const st = parseStamp(value, params)
        if (st) ev.recurrenceId = instant(st)
        break
      }
    }
  }
  return out
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** The days (as y, m, d) on which a rule produces an occurrence, in order, up to `limitDay`. */
function* ruleDays(st: Stamp, rule: Record<string, string>, limitDay: number, skipBefore: number): Generator<[number, number, number]> {
  const freq = rule.FREQ
  const interval = Math.max(1, Math.min(1000, Number(rule.INTERVAL) || 1))
  const byday = (rule.BYDAY ?? "").split(",").filter(Boolean).map((x) => {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x)
    return m ? { n: m[1] ? Number(m[1]) : 0, wd: DAYS.indexOf(m[2]) } : null
  }).filter((x): x is { n: number; wd: number } => !!x)
  const bymonthday = (rule.BYMONTHDAY ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= 31)
  const startDay = Date.UTC(st.y, st.m - 1, st.d)
  const at = (ms: number): [number, number, number] => {
    const d = new Date(ms)
    return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]
  }
  // Without COUNT the earlier occurrences don't matter: jump close to the window (whole periods only).
  const jump = (first: number, period: number) => (skipBefore > first ? first + Math.floor((skipBefore - first) / period) * period : first)
  if (freq === "DAILY") {
    for (let t = jump(startDay, interval * 86_400_000); t <= limitDay; t += interval * 86_400_000) yield at(t)
  } else if (freq === "WEEKLY") {
    const wds = byday.length ? [...new Set(byday.map((b) => b.wd))].sort() : [new Date(startDay).getUTCDay()]
    // Weeks start on Monday (WKST is rarely anything else).
    const weekStart = startDay - ((new Date(startDay).getUTCDay() + 6) % 7) * 86_400_000
    for (let w = jump(weekStart, interval * 7 * 86_400_000); w <= limitDay; w += interval * 7 * 86_400_000) {
      for (const wd of [...wds].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))) {
        const t = w + ((wd + 6) % 7) * 86_400_000
        if (t >= startDay && t <= limitDay) yield at(t)
      }
    }
  } else if (freq === "MONTHLY" || freq === "YEARLY") {
    for (let k = 0; ; k += interval) {
      const months = freq === "MONTHLY" ? [st.m - 1 + k] : [(st.y + k) * 12 + st.m - 1 - st.y * 12]
      const y = st.y + Math.floor(months[0] / 12)
      const m = (((months[0] % 12) + 12) % 12) + 1
      if (Date.UTC(y, m - 1, 1) > limitDay) return
      const dim = daysIn(y, m)
      let days: number[]
      if (bymonthday.length) days = bymonthday.map((n) => (n > 0 ? n : dim + 1 + n)).filter((n) => n >= 1 && n <= dim)
      else if (byday.length) {
        days = []
        for (const b of byday) {
          const all: number[] = []
          for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === b.wd) all.push(d)
          if (b.n === 0) days.push(...all)
          else {
            const pick = b.n > 0 ? all[b.n - 1] : all[all.length + b.n]
            if (pick) days.push(pick)
          }
        }
      } else days = st.d <= dim ? [st.d] : [] // the 31st doesn't happen in short months
      for (const d of [...new Set(days)].sort((a, b) => a - b)) {
        const t = Date.UTC(y, m - 1, d)
        if (t >= startDay && t <= limitDay) yield [y, m, d]
      }
    }
  }
}

/** The occurrences of the events that overlap [from, to). */
export function expand(events: RawEvent[], from: number, to: number): IcalEvent[] {
  const out: IcalEvent[] = []
  const moved = new Map<string, Set<number>>()
  for (const e of events) if (e.recurrenceId !== undefined && e.uid) (moved.get(e.uid) ?? moved.set(e.uid, new Set()).get(e.uid)!).add(e.recurrenceId)
  for (const e of events) {
    const st = e.start
    const begin = instant(st)
    const length = e.end ? Math.max(0, instant(e.end) - begin) : e.duration !== undefined ? Math.max(0, e.duration) : st.allDay ? 86_400_000 : 0
    const push = (start: number) => {
      if (e.cancelled || start >= to || start + Math.max(length, 1) <= from) return
      out.push({ uid: e.uid, title: e.title || "(no title)", location: e.location, allDay: st.allDay, start, end: start + length })
    }
    if (!e.rrule || e.recurrenceId !== undefined || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(e.rrule.FREQ)) {
      push(begin)
      continue
    }
    const until = e.rrule.UNTIL ? parseStamp(e.rrule.UNTIL, {}) : null
    const untilMs = until ? (until.allDay ? Date.UTC(until.y, until.m - 1, until.d, 23, 59, 59) : instant({ ...until, utc: true })) : Infinity
    const count = e.rrule.COUNT ? Math.max(1, Math.min(100_000, Number(e.rrule.COUNT) || 1)) : Infinity
    const skip = new Set([...e.exdates, ...(moved.get(e.uid) ?? [])])
    // Days are walked a little past the window (zones shift a day at most).
    const limitDay = Math.min(to + 2 * 86_400_000, untilMs === Infinity ? Infinity : untilMs + 86_400_000)
    let n = 0
    let steps = 0
    for (const [y, m, d] of ruleDays(st, e.rrule, limitDay, count === Infinity ? from - 2 * 86_400_000 : -Infinity)) {
      if (++steps > 20_000) break
      const t = st.allDay ? Date.UTC(y, m - 1, d) : st.utc ? Date.UTC(y, m - 1, d, st.h, st.mi, st.s) : wallToUtc(y, m, d, st.h, st.mi, st.s, st.tz ? zone(st.tz) : null)
      if (t < begin) continue
      if (t > untilMs || n >= count) break
      n++
      if (!skip.has(t)) push(t)
      if (t >= to) break
    }
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 2000)
}
