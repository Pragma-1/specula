"use client"

import { useEffect, useState } from "react"
import { Loader2, Zap } from "lucide-react"
import { toast } from "sonner"
import { AppIcon } from "@/components/widgets/app-tile"
import { useDashboard } from "@/hooks/use-dashboard"
import { usePolling } from "@/hooks/use-polling"
import type { Release, ReleaseHost } from "@/lib/integrations/catalog"
import type { BlockOf } from "@/lib/schema"
import { cn, formatBytes, formatDuration, isSafeHref } from "@/lib/utils"

// --- Server resources -------------------------------------------------------

type SystemStats = {
  cpu: { percent: number; cores: number; load: number[] }
  memory: { total: number; used: number; percent: number }
  disk: { path: string; total: number; used: number; percent: number } | { path: string; error: string }
  uptime: number
}

function Meter({ label, value, detail }: { label: string; value: number; detail: string }) {
  const pct = Math.max(0, Math.min(100, value))
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className="truncate text-xs text-muted-foreground tabular-nums">{detail}</span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
        role="meter"
        aria-label={label}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={cn("h-full rounded-full transition-[width] duration-700", pct >= 90 ? "bg-down" : "bg-primary")}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

export function SystemWidget({ block }: { block: BlockOf<"system"> }) {
  const { showCpu, showMemory, showDisk, showUptime } = block.props
  const { data, error } = usePolling<SystemStats>(`/api/system?block=${encodeURIComponent(block.id)}`, 5000)

  if (error && !data) return <p className="px-4 pb-4 text-sm text-muted-foreground">{error}</p>
  if (!data) return <div className="mx-4 mb-4 h-24 animate-pulse rounded-lg bg-muted/60" aria-label="Loading" />

  return (
    <div className="flex h-full flex-col gap-3.5 px-4 pb-4">
      {showCpu && (
        <Meter label="CPU" value={data.cpu.percent} detail={`${data.cpu.percent.toFixed(0)}% of ${data.cpu.cores} cores`} />
      )}
      {showMemory && (
        <Meter
          label="Memory"
          value={data.memory.percent}
          detail={`${formatBytes(data.memory.used)} of ${formatBytes(data.memory.total)}`}
        />
      )}
      {showDisk &&
        ("error" in data.disk ? (
          <p className="text-xs text-muted-foreground">
            Disk {data.disk.path}: {data.disk.error}
          </p>
        ) : (
          <Meter
            label={`Disk ${data.disk.path}`}
            value={data.disk.percent}
            detail={`${formatBytes(data.disk.used)} of ${formatBytes(data.disk.total)}`}
          />
        ))}
      {showUptime && (
        <p className="mt-auto text-xs text-muted-foreground">
          Up {formatDuration(data.uptime)}, load {data.cpu.load.map((l) => l.toFixed(2)).join(" ")}
        </p>
      )}
    </div>
  )
}

// --- RSS --------------------------------------------------------------------

type FeedResponse = { items: Array<{ title: string; link: string; date: string | null; source: string }>; errors: string[] }

function ago(iso: string | null): string {
  if (!iso) return ""
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "narrow" })
  if (s < 3600) return rtf.format(-Math.max(1, Math.round(s / 60)), "minute")
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour")
  return rtf.format(-Math.round(s / 86400), "day")
}

export function RssWidget({ block, editing }: { block: BlockOf<"rss">; editing: boolean }) {
  const hasFeeds = block.props.feeds.some(Boolean)
  const key = `${block.id}:${block.props.feeds.join(",")}:${block.props.limit}`
  const { data, error } = usePolling<FeedResponse>(
    hasFeeds ? `/api/rss?block=${encodeURIComponent(block.id)}&k=${encodeURIComponent(key)}` : null,
    10 * 60_000,
  )

  if (!hasFeeds) {
    return <p className="px-4 pb-4 text-sm text-muted-foreground">{editing ? "Add a feed URL in this block's settings." : "No feeds yet."}</p>
  }
  if (error && !data) return <p className="px-4 pb-4 text-sm text-muted-foreground">{error}</p>
  if (!data) return <div className="mx-4 mb-4 h-24 animate-pulse rounded-lg bg-muted/60" aria-label="Loading" />

  return (
    <div className="h-full overflow-y-auto px-2 pb-2">
      {data.items.length === 0 && (
        <p className="px-2 text-sm text-muted-foreground">{data.errors[0] ?? "These feeds have no posts."}</p>
      )}
      <ul>
        {data.items.map((item, i) => (
          <li key={`${item.link}-${i}`}>
            <a
              href={isSafeHref(item.link) ? item.link : undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="block rounded-md px-2 py-2 transition-colors hover:bg-accent/70"
            >
              <span className="line-clamp-2 text-sm leading-snug">{item.title}</span>
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                {[block.props.showSource ? item.source : "", ago(item.date)].filter(Boolean).join(", ")}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

// --- Releases ----------------------------------------------------------------

const HOST_ICON: Record<ReleaseHost, string> = { github: "github", gitlab: "gitlab", codeberg: "codeberg", docker: "docker" }

export function ReleasesWidget({ block, editing }: { block: BlockOf<"releases">; editing: boolean }) {
  const has = block.props.sources.trim() !== ""
  const key = `${block.props.sources}:${block.props.skipPrereleases}`
  const { data, error } = usePolling<{ releases: Release[] }>(has ? `/api/releases?block=${encodeURIComponent(block.id)}&k=${encodeURIComponent(key)}` : null, 15 * 60_000)

  if (!has) return <p className="px-4 pb-4 text-sm text-muted-foreground">{editing ? "Add projects in this block's settings." : "No projects yet."}</p>
  if (error && !data) return <p className="px-4 pb-4 text-sm text-muted-foreground">{error}</p>
  if (!data) return <div className="mx-4 mb-4 h-24 animate-pulse rounded-lg bg-muted/60" aria-label="Loading" />
  if (!data.releases.length) return <p className="px-4 pb-4 text-sm text-muted-foreground">None of the lines is a project address. Check the block's settings.</p>
  const fresh = block.props.newDays * 86_400_000

  return (
    <ul className="flex h-full min-w-0 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
      {data.releases.map((r) => {
        const isNew = !!r.date && fresh > 0 && Date.now() - Date.parse(r.date) < fresh
        const name = r.source.replace(/^[a-z]+:/, "").replace(/^library\//, "")
        const body = (
          <>
            <AppIcon app={{ icon: `sh:${HOST_ICON[r.host]}`, url: "", name: r.host }} className="mt-0.5 size-4 shrink-0 text-[10px]" />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-sm" title={name}>
                  {name}
                </span>
                {r.version && (
                  <span className={cn("shrink-0 truncate text-xs font-medium tabular-nums", isNew ? "text-primary" : "text-muted-foreground")} title={r.version}>
                    {r.version}
                  </span>
                )}
              </span>
              <span className={cn("block truncate text-xs", r.error ? "text-down" : "text-muted-foreground")}>
                {r.error ?? [isNew ? "New" : "", r.prerelease ? "Pre-release" : "", ago(r.date ?? null)].filter(Boolean).join(" · ")}
              </span>
            </span>
          </>
        )
        return (
          <li key={r.source}>
            {r.url && isSafeHref(r.url) ? (
              <a href={r.url} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/70">
                {body}
              </a>
            ) : (
              <div className="flex min-w-0 items-start gap-2.5 px-2 py-1.5">{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// --- Webhook button ----------------------------------------------------------

export function WebhookWidget({ block, editing }: { block: BlockOf<"webhook">; editing: boolean }) {
  const p = block.props
  const authenticated = useDashboard((s) => s.auth.authenticated)
  const [busy, setBusy] = useState(false)
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  const ready = !!p.url
  const run = async () => {
    if (p.confirm && !armed) return setArmed(true)
    setArmed(false)
    setBusy(true)
    try {
      const res = await fetch("/api/webhook", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ block: block.id, action: "run" }) })
      const body = (await res.json().catch(() => null)) as { message?: string; error?: string } | null
      if (res.ok) toast(body?.message || "Done.")
      else toast.error(`${p.label} didn't work`, { description: body?.error ?? `HTTP ${res.status}` })
    } catch {
      toast.error(`${p.label} didn't work`, { description: "Can't reach the Specula server." })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex h-full items-center justify-center p-2">
      <button
        type="button"
        onClick={run}
        disabled={busy || editing || !authenticated || !ready}
        title={!authenticated ? "Sign in to use this button" : !ready ? "Set the address in this block's settings" : armed ? "Click again to send" : undefined}
        className={cn(
          "inline-flex size-full max-h-14 min-h-9 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-55",
          armed ? "border-down bg-down/10 text-down" : "border-border bg-hover/45 hover:bg-hover",
        )}
      >
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Zap className="size-4" aria-hidden />}
        <span className="truncate">{armed ? "Sure?" : p.label || "Run"}</span>
      </button>
    </div>
  )
}

// --- Embeds ------------------------------------------------------------------
// (Notes are in notes-widget.tsx: the Markdown renderer is only loaded on boards that have notes.)

export function IframeWidget({ block, editing }: { block: BlockOf<"iframe">; editing: boolean }) {
  const { url, allowFullscreen } = block.props
  if (!url) {
    return <p className="px-4 pb-4 text-sm text-muted-foreground">{editing ? "Set a page address in the settings." : "Nothing to show."}</p>
  }
  return (
    <iframe
      src={url}
      title={block.title || "Embedded page"}
      loading="lazy"
      referrerPolicy="no-referrer"
      allowFullScreen={allowFullscreen}
      // No allow-top-navigation: an embedded page can't redirect the dashboard away.
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
      className="h-full w-full border-0 bg-white"
    />
  )
}
