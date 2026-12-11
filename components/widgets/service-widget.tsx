"use client"

import { useEffect, useMemo, useState } from "react"
import {
  Archive, Camera, Check, ChevronLeft, ChevronRight, Download, FlaskConical, Gauge, ListChecks, Loader2, Pause, Play, Plug, Power, RefreshCw, RotateCw, ScanSearch, Search, Send, Shield, ShieldOff,
  SkipForward, Square, Thermometer, Ticket, Timer, ToggleLeft, ToggleRight, Trash2, Turtle, Volume2, X, Zap, type LucideIcon,
} from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "sonner"
import { usePolling } from "@/hooks/use-polling"
import { useDashboard } from "@/hooks/use-dashboard"
import { SERVICES, isServiceId, viewOf, type ActionIcon, type ActionRef, type Item, type Picture, type ServiceData, type Tone } from "@/lib/integrations/catalog"
import type { BlockOf } from "@/lib/schema"
import { cn } from "@/lib/utils"

type Answer = { data: ServiceData; interval: number }

const ICONS: Record<ActionIcon, LucideIcon> = {
  pause: Pause,
  play: Play,
  check: Check,
  x: X,
  refresh: RefreshCw,
  search: Search,
  shield: Shield,
  "shield-off": ShieldOff,
  test: FlaskConical,
  power: Power,
  stop: Square,
  rotate: RotateCw,
  "toggle-on": ToggleRight,
  "toggle-off": ToggleLeft,
  zap: Zap,
  gauge: Gauge,
  turtle: Turtle,
  timer: Timer,
  scan: ScanSearch,
  archive: Archive,
  camera: Camera,
  ticket: Ticket,
  plug: Plug,
  thermometer: Thermometer,
  volume: Volume2,
  skip: SkipForward,
  list: ListChecks,
  send: Send,
  download: Download,
  trash: Trash2,
}

const TONE_TEXT: Record<Tone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  down: "text-down",
  busy: "text-primary",
  idle: "text-muted-foreground",
}
const TONE_DOT: Record<Tone, string> = {
  ok: "bg-[var(--led-ok)]",
  warn: "bg-[var(--led-warn)]",
  down: "bg-[var(--led-down)]",
  busy: "bg-primary",
  idle: "bg-muted-foreground/45",
}

export function ServiceWidget({ block, editing }: { block: BlockOf<"service">; editing: boolean }) {
  const auth = useDashboard((s) => s.auth)
  const openSettings = useDashboard((s) => s.openBlockSettings)
  const p = block.props
  const service = isServiceId(p.service) ? SERVICES[p.service] : null
  const view = service ? (viewOf(service.id, p.view) ?? service.views[0]) : null
  // A different connection, view or size is a different answer: the key makes usePolling start over.
  const key = `${p.connection}:${view?.id}:${p.limit}:${p.allowVisitors}:${JSON.stringify(p.params ?? {})}`
  const url = p.connection && view ? `/api/service?block=${encodeURIComponent(block.id)}&k=${encodeURIComponent(key)}` : null
  const { data, error, reload, replace } = usePolling<Answer>(url, (view?.interval ?? 30) * 1000)

  if (!p.connection || !service) {
    return (
      <Empty>
        {editing || auth.authenticated ? (
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => openSettings(block.id)}>
            Pick a connection for this block.
          </button>
        ) : (
          "Nothing to show yet."
        )}
      </Empty>
    )
  }
  if (error && !data) return <Empty>{error}</Empty>
  if (!data) return <div className="mx-4 mb-4 h-24 animate-pulse rounded-lg bg-muted/60" aria-label="Loading" />

  const d = data.data
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 px-4 pb-3">
      {error && <p className="text-xs text-down">{error}</p>}
      {d.gallery && (d.gallery.length ? <Gallery pictures={d.gallery} blockId={block.id} /> : <p className="text-sm text-muted-foreground">{d.empty ?? "No pictures."}</p>)}
      {d.stats && d.stats.length > 0 && <Stats stats={d.stats} />}
      {d.meters && d.meters.length > 0 && <Meters meters={d.meters} />}
      {d.items && (
        <div className="-mx-2 min-h-0 flex-1 overflow-y-auto">
          {d.items.length === 0 ? (
            <p className="px-2 text-sm text-muted-foreground">{d.empty ?? "Nothing here."}</p>
          ) : (
            // A column, not a grid: a grid track grows to its longest line and would push past the block.
            <ul className="flex min-w-0 flex-col gap-0.5">
              {d.items.map((item) => (
                <Row key={item.id} item={item} blockId={block.id} onDone={(next) => (next ? replace({ ...data, data: next }) : reload())} />
              ))}
            </ul>
          )}
        </div>
      )}
      {!d.items && !d.gallery && !d.meters?.length && !d.stats?.length && <p className="text-sm text-muted-foreground">{d.empty ?? "Nothing here."}</p>}
      {(!!d.more || (d.actions && d.actions.length > 0)) && (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
          {!!d.more && <span className="mr-auto text-xs text-muted-foreground">+{d.more} more</span>}
          {d.actions?.map((a) => (
            <ActionButton key={a.id} action={a} blockId={block.id} withLabel onDone={(next) => (next ? replace({ ...data, data: next }) : reload())} />
          ))}
        </div>
      )}
    </div>
  )
}

/** One picture at a time, changing every 8 seconds; the pictures come through Specula. */
function Gallery({ pictures, blockId }: { pictures: Picture[]; blockId: string }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const n = pictures.length
  const i = index % n
  useEffect(() => {
    if (paused || n < 2) return
    const t = setInterval(() => {
      if (document.visibilityState === "visible") setIndex((x) => (x + 1) % n)
    }, 8000)
    return () => clearInterval(t)
  }, [paused, n])
  const src = (pic: Picture) => `/api/service/image?block=${encodeURIComponent(blockId)}&id=${encodeURIComponent(pic.id)}`
  const pic = pictures[i]
  return (
    <figure
      className="group relative -mx-1 min-h-0 flex-1 overflow-hidden rounded-lg bg-muted"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <img key={pic.id} src={src(pic)} alt={pic.caption || "Photo"} className="absolute inset-0 size-full object-cover motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700" />
      {/* The next one loads ahead, unseen. */}
      {n > 1 && <link rel="prefetch" as="image" href={src(pictures[(i + 1) % n])} />}
      {pic.caption && (
        <figcaption className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/60 to-transparent px-3 pt-6 pb-2 text-xs text-white">{pic.caption}</figcaption>
      )}
      {n > 1 && (
        <>
          <button type="button" aria-label="Previous photo" onClick={() => setIndex((x) => (x - 1 + n) % n)} className="absolute top-1/2 left-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100">
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <button type="button" aria-label="Next photo" onClick={() => setIndex((x) => (x + 1) % n)} className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100">
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </>
      )}
    </figure>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 pb-4 text-sm text-muted-foreground">{children}</p>
}

function Stats({ stats }: { stats: NonNullable<ServiceData["stats"]> }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-x-3 gap-y-2">
      {stats.map((s) => (
        <div key={s.label} className="min-w-0">
          <dt className="truncate text-xs text-muted-foreground">{s.label}</dt>
          <dd className={cn("truncate text-sm font-medium tabular-nums", s.tone && s.tone !== "idle" && s.tone !== "busy" && TONE_TEXT[s.tone])}>{s.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Meters({ meters }: { meters: NonNullable<ServiceData["meters"]> }) {
  return (
    <div className="grid gap-2.5 overflow-y-auto">
      {meters.map((m) => (
        <div key={m.label}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate">{m.label}</span>
            {m.detail && <span className="shrink-0 truncate text-xs text-muted-foreground tabular-nums">{m.detail}</span>}
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label={m.label} aria-valuenow={Math.round(m.percent)} aria-valuemin={0} aria-valuemax={100}>
            <div className={cn("h-full rounded-full transition-[width] duration-700", m.percent >= 90 ? "bg-down" : "bg-primary")} style={{ width: `${m.percent}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** "Today 21:00", "Tomorrow", "Fri 12 Dec": dates of upcoming releases and requests. */
function useWhen(iso: string | undefined, dateOnly: boolean | undefined) {
  return useMemo(() => {
    if (!iso) return null
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return null
    // A day without time is stored as midnight UTC: show it in UTC so it doesn't move a day.
    const tz = dateOnly ? "UTC" : undefined
    const dayKey = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(x)
    const days = Math.round((Date.parse(dayKey(d)) - Date.parse(dayKey(new Date()))) / 86_400_000)
    const rel = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
    const day = Math.abs(days) <= 1 ? rel.format(days, "day") : new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: "short", day: "numeric", month: "short" }).format(d)
    const label = day.charAt(0).toUpperCase() + day.slice(1)
    return dateOnly ? label : `${label}, ${new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(d)}`
  }, [iso, dateOnly])
}

function Row({ item, blockId, onDone }: { item: Item; blockId: string; onDone: (next?: ServiceData) => void }) {
  const when = useWhen(item.when, item.dateOnly)
  // A poster that doesn't load (offline, blocked) falls back to the status dot.
  const [imageFailed, setImageFailed] = useState(false)
  const tone = item.tone ?? "idle"
  const sub = [item.subtitle, ...(item.meta ?? [])].filter(Boolean).join(" · ")
  return (
    <li className="flex min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent/50">
      {item.image && !imageFailed ? (
        <img
          src={item.image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className="mt-0.5 h-10 w-7 shrink-0 rounded-sm bg-muted object-cover"
        />
      ) : (
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONE_DOT[tone])} aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm" title={item.title}>
            {item.title}
          </span>
          {(when || item.state) && <span className={cn("shrink-0 text-xs tabular-nums", when ? "text-muted-foreground" : TONE_TEXT[tone])}>{when ?? item.state}</span>}
        </div>
        {(sub || (when && item.state)) && (
          <p className="truncate text-xs text-muted-foreground" title={sub}>
            {when && item.state ? <span className={cn("mr-1", TONE_TEXT[tone])}>{item.state}</span> : null}
            {sub}
          </p>
        )}
        {item.progress !== undefined && item.progress < 100 && (
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(item.progress)} aria-valuemin={0} aria-valuemax={100} aria-label={`${item.title}: ${Math.round(item.progress)} %`}>
            <div className={cn("h-full rounded-full", tone === "busy" ? "bg-primary" : tone === "down" ? "bg-down" : "bg-muted-foreground/50")} style={{ width: `${item.progress}%` }} />
          </div>
        )}
      </div>
      {item.actions?.map((a) => <ActionButton key={a.id} action={a} blockId={blockId} target={item.id} itemTitle={item.title} onDone={onDone} />)}
    </li>
  )
}

function ActionButton({
  action,
  blockId,
  target,
  itemTitle,
  withLabel,
  onDone,
}: {
  action: ActionRef
  blockId: string
  target?: string
  itemTitle?: string
  withLabel?: boolean
  onDone: (next?: ServiceData) => void
}) {
  const [busy, setBusy] = useState(false)
  const [armed, setArmed] = useState(false)
  // A second click confirms; after a few seconds the button forgets the first one.
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  const Icon = ICONS[action.icon] ?? RefreshCw
  const label = itemTitle ? `${action.label}: ${itemTitle}` : action.label

  const [asking, setAsking] = useState(false)

  const send = async (value?: string | number) => {
    setArmed(false)
    setBusy(true)
    try {
      const res = await fetch("/api/service", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ block: blockId, action: action.id, target, value }),
      })
      const body = (await res.json().catch(() => null)) as { message?: string; error?: string; data?: ServiceData } | null
      if (!res.ok) toast.error(`${action.label} didn't work`, { description: body?.error ?? `HTTP ${res.status}` })
      // Longer messages (a voucher code, say) stay up longer.
      else if (body?.message) toast(body.message, { duration: body.message.length > 60 ? 15_000 : 4_000 })
      onDone(res.ok ? body?.data : undefined)
      return res.ok
    } catch {
      toast.error(`${action.label} didn't work`, { description: "Can't reach the Specula server." })
      return false
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    // A button that takes a value asks for it first; sending it is the confirmation.
    if (action.input) return setAsking(true)
    if (action.confirm && !armed) {
      setArmed(true)
      return
    }
    await send()
  }

  return (
    <>
      <button
        type="button"
        onClick={run}
        disabled={busy}
        title={armed ? action.confirm : label}
        aria-label={armed ? `Confirm: ${label}` : label}
        className={cn(
          "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors disabled:opacity-60",
          withLabel || armed ? "h-7 border border-border bg-hover/45 px-2.5 hover:bg-hover" : "size-7 text-muted-foreground hover:bg-hover hover:text-foreground",
          armed && "border-down bg-down/10 text-down hover:bg-down/15 hover:text-down",
        )}
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5" aria-hidden />}
        {/* Short questions ("Shut down?") fit the button; longer ones stay in its tooltip. */}
        {armed ? (action.confirm && action.confirm.length <= 18 ? action.confirm : "Sure?") : withLabel ? action.label : null}
      </button>
      {action.input && <ValueDialog open={asking} onOpenChange={setAsking} action={action} title={label} busy={busy} onSend={async (v) => (await send(v)) && setAsking(false)} />}
    </>
  )
}

/** Asks for the value of a button: a number with its range, a short text, or one of a few options. */
function ValueDialog({
  open,
  onOpenChange,
  action,
  title,
  busy,
  onSend,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  action: ActionRef
  title: string
  busy: boolean
  onSend: (value: string | number) => void
}) {
  const input = action.input!
  const initial = input.kind === "number" ? String(input.value ?? input.min) : input.kind === "choice" ? (input.value ?? input.options[0] ?? "") : ""
  const [value, setValue] = useState(initial)
  useEffect(() => {
    if (open) setValue(initial)
  }, [open, initial])
  const n = Number(value)
  const error =
    input.kind === "number"
      ? value.trim() === "" || !Number.isFinite(n) || n < input.min || n > input.max
        ? `From ${input.min} to ${input.max}${input.unit ? ` ${input.unit}` : ""}`
        : null
      : input.kind === "text"
        ? value.trim() === "" ? "Enter something" : value.length > input.max ? `At most ${input.max} characters` : null
        : input.options.includes(value) ? null : "Pick one"
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (error || busy) return
    onSend(input.kind === "number" ? n : value.trim())
  }
  const id = `v-${action.id}`
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {action.confirm && <DialogDescription>{action.confirm}</DialogDescription>}
          </DialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor={id} className="text-sm font-medium">
              {input.label}
            </label>
            {input.kind === "choice" ? (
              <Select value={value} onValueChange={setValue}>
                <SelectTrigger id={id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {input.options.map((o) => (
                    <SelectItem key={o} value={o}>
                      {o}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="flex items-center gap-2">
                <Input
                  id={id}
                  autoFocus
                  type={input.kind === "number" ? "number" : "text"}
                  inputMode={input.kind === "number" ? "decimal" : undefined}
                  min={input.kind === "number" ? input.min : undefined}
                  max={input.kind === "number" ? input.max : undefined}
                  step={input.kind === "number" ? (input.step ?? "any") : undefined}
                  maxLength={input.kind === "text" ? input.max : undefined}
                  placeholder={input.kind === "text" ? input.placeholder : undefined}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  aria-invalid={!!error}
                />
                {input.kind === "number" && input.unit && <span className="shrink-0 text-sm text-muted-foreground">{input.unit}</span>}
              </div>
            )}
            {error && value !== initial && <p className="text-xs text-down">{error}</p>}
          </div>
          <DialogFooter>
            <button type="button" onClick={() => onOpenChange(false)} className="h-9 rounded-md px-3 text-sm hover:bg-hover">
              Cancel
            </button>
            <button type="submit" disabled={!!error || busy} className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {action.label}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
