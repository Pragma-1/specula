"use client"

import { useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import type { BlockOf } from "@/lib/schema"
import type { CalEvent } from "@/lib/integrations/catalog"
import { useLocaleContext } from "@/hooks/use-locale-context"
import { usePolling } from "@/hooks/use-polling"
import { cn } from "@/lib/utils"

/**
 * The current time, ticking. With the browser's locale and time zone known on
 * the server it starts right away (rendered with the page); otherwise after load.
 */
function useNow(stepMs: number, known: boolean) {
  const [now, setNow] = useState<Date | null>(() => (known ? new Date() : null))
  useEffect(() => {
    // Ticks right on the full second or minute (not some seconds after it), and again
    // straight away when the tab comes back or the computer wakes up.
    let t: ReturnType<typeof setTimeout>
    const tick = () => {
      const d = new Date()
      setNow(d)
      t = setTimeout(tick, stepMs - (d.getTime() % stepMs) + 15)
    }
    const wake = () => {
      if (document.visibilityState !== "visible") return
      clearTimeout(t)
      tick()
    }
    tick()
    document.addEventListener("visibilitychange", wake)
    return () => {
      clearTimeout(t)
      document.removeEventListener("visibilitychange", wake)
    }
  }, [stepMs])
  return now
}

const cityOf = (tz: string) => tz.split("/").pop()?.replace(/_/g, " ") ?? tz

function greetingFor(hour: number) {
  if (hour < 5) return "Good night"
  if (hour < 12) return "Good morning"
  if (hour < 18) return "Good afternoon"
  if (hour < 22) return "Good evening"
  return "Good night"
}

/**
 * How wide a time reads, in em, for the clock's own font size (generous, so
 * it also fits the monospaced and serif fonts): digits ~0.62, colons and
 * spaces less, letters (AM/PM, other scripts) more.
 */
export function timeEms(text: string | undefined): number {
  if (!text) return 3.2
  let em = 0
  for (const ch of text) em += /\d/.test(ch) ? 0.64 : ch === ":" || ch === "." ? 0.45 : /\s/.test(ch) ? 0.3 : 0.75
  return Math.round(em * 1.06 * 100) / 100
}

function fmt(now: Date, opts: Intl.DateTimeFormatOptions, locale?: string): string | null {
  try {
    return new Intl.DateTimeFormat(locale, opts).format(now)
  } catch {
    return null // unknown time zone
  }
}

/** "2026-11-10" in a time zone (en-CA formats dates as ISO), comparable as text. */
function dayKey(now: Date, timeZone: string | undefined): string | null {
  try {
    return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(now)
  } catch {
    return null
  }
}

export function ClockWidget({ block }: { block: BlockOf<"clock"> }) {
  const { timezone, hour12, showSeconds, showDate, greeting, greetingName, zones } = block.props
  // On the server (and while hydrating) the browser's locale and time zone come from its
  // cookie; afterwards the browser's own are used, so a changed setting shows at once.
  const seen = useLocaleContext()
  const [live, setLive] = useState(false)
  useEffect(() => setLive(true), [])
  const ctx = live ? null : seen
  const now = useNow(showSeconds ? 1000 : 60_000, seen !== null)
  const tz = timezone || ctx?.timeZone || undefined
  const loc = ctx?.locale

  const view = useMemo(() => {
    if (!now) return null
    const time = fmt(now, { hour: "2-digit", minute: "2-digit", second: showSeconds ? "2-digit" : undefined, hour12, timeZone: tz }, loc)
    const date = fmt(now, { weekday: "long", day: "numeric", month: "long", timeZone: tz }, loc)
    const hour = Number(fmt(now, { hour: "numeric", hourCycle: "h23", timeZone: tz }, loc) ?? now.getHours())
    const extra = zones.map((z) => ({
      label: z.label || cityOf(z.timezone),
      time: fmt(now, { hour: "2-digit", minute: "2-digit", hour12, timeZone: z.timezone || undefined }, loc) ?? "--:--",
      // "+1" when the other place is already on the next day (or "−1" on the previous one)
      day: (() => {
        const here = dayKey(now, tz)
        const there = dayKey(now, z.timezone || undefined)
        if (!here || !there || here === there) return ""
        return there > here ? "+1" : "−1"
      })(),
    }))
    return { time: time ?? "--:--", date: date ?? "Unknown time zone", hello: greetingFor(hour), extra }
  }, [now, hour12, showSeconds, tz, loc, zones])

  return (
    <div className="clock-root flex h-full flex-col px-5 py-3">
      {greeting && view && (
        <p className="clock-greeting truncate text-sm font-medium text-muted-foreground" suppressHydrationWarning>
          {view.hello}
          {greetingName.trim() && `, ${greetingName.trim()}`}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col justify-center [container-type:size]">
        <time
          suppressHydrationWarning
          dateTime={now?.toISOString()}
          className="leading-[0.9] font-[650] tracking-[-0.03em] whitespace-nowrap tabular-nums"
          // The block's height sets the size; the width only limits it when the time
          // would no longer fit (so widening a block doesn't make the time grow).
          style={{ fontSize: `clamp(1.25rem, min(62cqh, calc(100cqw / ${timeEms(view?.time)})), 7rem)` }}
        >
          {view?.time ?? " "}
        </time>
      </div>
      {showDate && (
        <div className="clock-date mt-1.5 truncate text-sm text-muted-foreground" suppressHydrationWarning>
          {view?.date}
          {timezone && <span className="opacity-70"> in {cityOf(timezone)}</span>}
        </div>
      )}
      {view && view.extra.length > 0 && (
        <ul className="clock-zones mt-2.5 grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-4 gap-y-1 border-t pt-2.5">
          {view.extra.map((z, i) => (
            <li key={i} className="flex min-w-0 items-baseline justify-between gap-2 text-sm">
              <span className="truncate text-muted-foreground">{z.label}</span>
              <span className="shrink-0 font-medium tabular-nums" suppressHydrationWarning>
                {z.time}
                {z.day && <sup className="ml-0.5 text-[0.65em] text-muted-foreground">{z.day}</sup>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type CalAnswer = { events: CalEvent[]; errors?: string[]; hidden?: boolean }

const pad2 = (n: number) => String(n).padStart(2, "0")
const ymd = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`

export function CalendarWidget({ block }: { block: BlockOf<"calendar"> }) {
  const mondayFirst = block.props.weekStart === "monday"
  // Like the clock: the server renders with the browser's locale and time zone from its
  // cookie, the browser takes over with its own after loading. On a first visit (no
  // cookie yet) the month appears after loading, so server and browser never disagree.
  const seen = useLocaleContext()
  const [live, setLive] = useState(false)
  useEffect(() => setLive(true), [])
  const ctx = live ? null : seen
  const now = useNow(60_000, seen !== null)
  const [offset, setOffset] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const loc = ctx?.locale
  const tz = ctx?.timeZone

  const view = useMemo(() => {
    if (!now) return null
    // Today's date where the viewer is, then the month grid in plain calendar arithmetic (UTC).
    const [y, m, d] = (dayKey(now, tz) ?? dayKey(now, undefined)!).split("-").map(Number)
    const first = new Date(Date.UTC(y, m - 1 + offset, 1))
    const fy = first.getUTCFullYear()
    const fm = first.getUTCMonth() + 1
    const lead = (first.getUTCDay() + (mondayFirst ? 6 : 0)) % 7
    const daysInMonth = new Date(Date.UTC(fy, fm, 0)).getUTCDate()
    const thisMonth = fy === y && fm === m
    const cells: Array<{ day: number; key: string; today: boolean } | null> = Array.from({ length: lead }, () => null)
    for (let day = 1; day <= daysInMonth; day++) cells.push({ day, key: ymd(fy, fm, day), today: thisMonth && day === d })
    // 1 January 2024 was a Monday, 7 January a Sunday.
    const weekdays = Array.from({ length: 7 }, (_, i) =>
      new Intl.DateTimeFormat(loc, { weekday: "narrow", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, (mondayFirst ? 1 : 7) + i))),
    )
    return {
      title: new Intl.DateTimeFormat(loc, { month: "long", year: "numeric", timeZone: "UTC" }).format(first),
      cells,
      weekdays,
      today: ymd(y, m, d),
      from: ymd(fy, fm, 1),
      to: ymd(fy, fm, daysInMonth),
    }
  }, [now, offset, mondayFirst, loc, tz])

  const sources = block.props.connections.length + block.props.feeds.length
  const key = `${block.props.connections.join(",")}|${block.props.feeds.join(",")}|${block.props.allowVisitors}`
  const { data } = usePolling<CalAnswer>(
    sources && view ? `/api/calendar?block=${encodeURIComponent(block.id)}&from=${view.from}&to=${view.to}&k=${encodeURIComponent(key)}` : null,
    5 * 60_000,
  )

  /** The entries of each day, in the viewer's time zone. */
  const byDay = useMemo(() => {
    const map = new Map<string, CalEvent[]>()
    const add = (k: string, e: CalEvent) => (map.get(k) ?? map.set(k, []).get(k)!).push(e)
    for (const e of data?.events ?? []) {
      if (e.day) {
        const startMs = Date.parse(`${e.day}T00:00:00Z`)
        const endMs = e.end ? Date.parse(`${e.end}T00:00:00Z`) : startMs + 86_400_000
        for (let t = startMs, n = 0; t < endMs && n < 62; t += 86_400_000, n++) add(new Date(t).toISOString().slice(0, 10), e)
      } else if (e.start) {
        const k = dayKey(new Date(e.start), tz)
        if (k) add(k, e)
      }
    }
    for (const list of map.values()) list.sort((a, b) => (a.day ? 0 : 1) - (b.day ? 0 : 1) || (a.start ?? "").localeCompare(b.start ?? ""))
    return map
  }, [data, tz])

  if (!view) return <div className="h-full" aria-busy="true" />

  const selected = picked && picked.slice(0, 7) === view.from.slice(0, 7) ? picked : offset === 0 ? view.today : null
  const entries = selected ? (byDay.get(selected) ?? []) : []
  const time = (iso: string) => new Intl.DateTimeFormat(loc, { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(new Date(iso))
  const dayTitle = (k: string) => new Intl.DateTimeFormat(loc, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${k}T12:00:00Z`))

  return (
    <div className="flex h-full min-h-0 flex-col px-4 pt-3 pb-4">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            setOffset(0)
            setPicked(null)
          }}
          className="text-base font-[650] tracking-[-0.01em]"
          title="Back to this month"
        >
          {view.title}
        </button>
        <div className="flex gap-0.5">
          <button type="button" aria-label="Previous month" onClick={() => setOffset((o) => o - 1)} className="rounded-md p-1 hover:bg-accent">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" aria-label="Next month" onClick={() => setOffset((o) => o + 1)} className="rounded-md p-1 hover:bg-accent">
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-7 content-start gap-y-1 text-center text-sm" role="grid">
        {view.weekdays.map((w, i) => (
          <div key={i} className="pb-1 text-xs text-muted-foreground" role="columnheader">
            {w}
          </div>
        ))}
        {view.cells.map((c, i) => {
          const list = c ? byDay.get(c.key) : undefined
          return (
            <div key={i} className="grid place-items-center" role="gridcell">
              {c &&
                (sources ? (
                  <button
                    type="button"
                    onClick={() => setPicked(c.key)}
                    aria-label={`${dayTitle(c.key)}${list?.length ? `, ${list.length} ${list.length === 1 ? "entry" : "entries"}` : ""}`}
                    aria-pressed={selected === c.key}
                    aria-current={c.today ? "date" : undefined}
                    className={cn(
                      "relative grid size-7 place-items-center rounded-full tabular-nums transition-colors hover:bg-accent",
                      c.today && "bg-primary font-semibold text-primary-foreground hover:bg-primary/90",
                      selected === c.key && !c.today && "ring-1 ring-border ring-inset bg-accent",
                    )}
                  >
                    {c.day}
                    {list && list.length > 0 && (
                      <span className="absolute -bottom-1 flex gap-px" aria-hidden>
                        {list.slice(0, 3).map((e, j) => (
                          <span key={j} className={cn("size-1 rounded-full", e.tone === "ok" ? "bg-[var(--led-ok)]" : e.tone === "warn" ? "bg-[var(--led-warn)]" : "bg-primary")} />
                        ))}
                      </span>
                    )}
                  </button>
                ) : (
                  <span
                    className={cn("grid size-7 place-items-center rounded-full tabular-nums", c.today && "bg-primary font-semibold text-primary-foreground")}
                    aria-current={c.today ? "date" : undefined}
                  >
                    {c.day}
                  </span>
                ))}
            </div>
          )
        })}
      </div>
      {sources > 0 && selected && !data?.hidden && (
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto border-t pt-2">
          <p className="mb-1 text-xs text-muted-foreground">{dayTitle(selected)}</p>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">{data ? "Nothing on this day." : "Loading…"}</p>
          ) : (
            <ul className="grid gap-1.5">
              {entries.slice(0, 30).map((e, i) => (
                <li key={i} className="flex min-w-0 gap-2.5 text-sm">
                  <span className="w-11 shrink-0 text-xs tabular-nums text-muted-foreground">{e.start ? time(e.start) : "All day"}</span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate", e.tone === "ok" && "text-ok")} title={e.title}>
                      {e.title}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{[e.detail, e.source].filter(Boolean).join(" · ")}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data?.errors?.map((err) => (
            <p key={err} className="mt-1 text-xs text-down">
              {err}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
