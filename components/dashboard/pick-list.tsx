"use client"

import { useEffect, useMemo, useState } from "react"
import { Loader2, RotateCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import type { PickOption } from "@/lib/integrations/catalog"
import { cn } from "@/lib/utils"

/** Names for Home Assistant's entity types; anything else shows its own name. */
const GROUP_NAMES: Record<string, string> = {
  alarm_control_panel: "Alarm panels",
  automation: "Automations",
  binary_sensor: "Binary sensors",
  button: "Buttons",
  calendar: "Calendars",
  camera: "Cameras",
  climate: "Thermostats",
  cover: "Covers",
  device_tracker: "Device trackers",
  fan: "Fans",
  humidifier: "Humidifiers",
  input_boolean: "Toggles (helpers)",
  input_button: "Buttons (helpers)",
  input_number: "Numbers (helpers)",
  input_select: "Options (helpers)",
  input_text: "Texts (helpers)",
  light: "Lights",
  lock: "Locks",
  media_player: "Media players",
  number: "Numbers",
  person: "People",
  remote: "Remotes",
  scene: "Scenes",
  script: "Scripts",
  select: "Options",
  sensor: "Sensors",
  siren: "Sirens",
  sun: "Sun",
  switch: "Switches",
  update: "Updates",
  vacuum: "Vacuums",
  valve: "Valves",
  water_heater: "Water heaters",
  weather: "Weather",
  zone: "Zones",
}
const groupName = (g: string) => GROUP_NAMES[g] ?? g.replace(/_/g, " ")

const ALL = "__all"
const PICKED = "__picked"
/** Rows drawn at once; the search narrows the rest. */
const SHOWN = 150
const KEEP_MS = 30_000

// The same list again within half a minute (closing and reopening the settings) comes from here.
const loaded = new Map<string, { at: number; options: PickOption[] }>()

/** Same splitting as the server's check: one value per line (or comma), no doubles. */
export const splitList = (text: string) => [...new Set(text.split(/[\r\n,]+/).map((x) => x.trim()).filter(Boolean))]

/**
 * Pick the values of a list parameter from what the service has (Home Assistant's entities):
 * search, filter by type, tick. The choice is the same one-per-line text the block keeps, so
 * typing it stays possible ("Edit as text") and the server checks it the same way.
 */
export function PickList({
  id,
  connection,
  paramKey,
  value,
  max,
  placeholder,
  onChange,
}: {
  id: string
  connection: string
  paramKey: string
  value: string
  max: number
  placeholder?: string
  onChange: (value: string) => void
}) {
  const cacheKey = `${connection}:${paramKey}`
  const [options, setOptions] = useState<PickOption[] | null>(() => {
    const hit = loaded.get(cacheKey)
    return hit && Date.now() - hit.at < KEEP_MS ? hit.options : null
  })
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState("")
  const [group, setGroup] = useState(ALL)
  const [asText, setAsText] = useState(false)

  useEffect(() => {
    const hit = loaded.get(cacheKey)
    if (hit && Date.now() - hit.at < KEEP_MS) {
      setOptions(hit.options)
      setError(null)
      return
    }
    const ctl = new AbortController()
    setLoading(true)
    setError(null)
    fetch(`/api/service/options?connection=${encodeURIComponent(connection)}&key=${encodeURIComponent(paramKey)}`, { cache: "no-store", signal: ctl.signal })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { options?: PickOption[]; error?: string } | null
        if (!res.ok || !Array.isArray(body?.options)) throw new Error(body?.error ?? `HTTP ${res.status}`)
        loaded.set(cacheKey, { at: Date.now(), options: body.options })
        setOptions(body.options)
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setError(e.message)
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false)
      })
    return () => ctl.abort()
  }, [cacheKey, connection, paramKey, reload])

  const picked = useMemo(() => splitList(value), [value])
  const pickedSet = useMemo(() => new Set(picked), [picked])
  const full = picked.length >= max

  const groups = useMemo(() => {
    const counts = new Map<string, number>()
    for (const o of options ?? []) counts.set(o.group, (counts.get(o.group) ?? 0) + 1)
    return [...counts].sort((a, b) => groupName(a[0]).localeCompare(groupName(b[0])))
  }, [options])

  const rows = useMemo(() => {
    const byValue = new Map((options ?? []).map((o) => [o.value, o]))
    let list: PickOption[]
    if (group === PICKED) {
      // Keep the block's order; values the service doesn't have (anymore) show as such.
      list = picked.map((v) => byValue.get(v) ?? { value: v, label: v, group: v.split(".")[0] ?? "", detail: "not found" })
    } else {
      list = group === ALL ? (options ?? []) : (options ?? []).filter((o) => o.group === group)
    }
    const q = query.trim().toLowerCase()
    if (q) {
      const words = q.split(/\s+/)
      list = list.filter((o) => {
        const hay = `${o.label} ${o.value}`.toLowerCase()
        return words.every((w) => hay.includes(w))
      })
    }
    return list
  }, [options, group, query, picked])

  const toggle = (v: string) => {
    if (pickedSet.has(v)) onChange(picked.filter((x) => x !== v).join("\n"))
    else if (!full) onChange([...picked, v].join("\n"))
  }

  if (asText || (error && !options)) {
    return (
      <div className="grid gap-1.5">
        <Textarea id={id} rows={5} spellCheck={false} className="font-mono text-xs" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {error && !options ? (
            <>
              <span className="text-destructive">Couldn't load the list: {error}</span>
              <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setReload((n) => n + 1)}>
                Try again
              </button>
            </>
          ) : (
            <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setAsText(false)}>
              Pick from the list
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input id={id} className="pl-8" placeholder="Search by name or ID" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} autoComplete="off" />
        </div>
        <Select value={group} onValueChange={setGroup}>
          <SelectTrigger className="w-40 shrink-0" aria-label="Type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-80">
            <SelectItem value={ALL}>All types</SelectItem>
            <SelectItem value={PICKED}>Picked ({picked.length})</SelectItem>
            {groups.length > 0 && <SelectSeparator />}
            {groups.map(([g, n]) => (
              <SelectItem key={g} value={g}>
                {groupName(g)} ({n})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="max-h-72 overflow-y-auto rounded-md border" role="group" aria-label="Search results">
        {!options ? (
          <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading the list…
          </p>
        ) : rows.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">{group === PICKED && !query ? "Nothing picked yet." : "Nothing matches."}</p>
        ) : (
          <ul className="divide-y">
            {rows.slice(0, SHOWN).map((o) => {
              const on = pickedSet.has(o.value)
              const off = !on && full
              return (
                <li key={o.value}>
                  <label className={cn("flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-accent/50", on && "bg-accent/30", off && "cursor-not-allowed opacity-50")}>
                    <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={on} disabled={off} onChange={() => toggle(o.value)} />
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate text-sm">{o.label}</span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">{o.value}</span>
                    </span>
                    {o.detail && <span className={cn("max-w-24 shrink-0 truncate text-xs text-muted-foreground", o.detail === "not found" && "text-destructive")}>{o.detail}</span>}
                  </label>
                </li>
              )
            })}
          </ul>
        )}
        {rows.length > SHOWN && <p className="border-t p-2 text-center text-xs text-muted-foreground">{rows.length - SHOWN} more. Search or pick a type to narrow it down.</p>}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className={cn(full && "text-foreground")}>
          {picked.length} of at most {max} picked
        </span>
        {picked.length > 0 && (
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => onChange("")}>
            Clear
          </button>
        )}
        <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setAsText(true)}>
          Edit as text
        </button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto h-6 px-2 text-xs"
          disabled={loading}
          onClick={() => {
            loaded.delete(cacheKey)
            setReload((n) => n + 1)
          }}
        >
          <RotateCw className={cn("size-3", loading && "animate-spin")} /> Reload
        </Button>
      </div>
    </div>
  )
}
