import pkg from "@/package.json"
import type { ActionRef, Item, ServiceData, Stat } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { ServiceError, arr, expectOk, getJson, num, obj, request, str } from "@/lib/server/integrations/http"
import type { Adapter, ViewOptions } from "@/lib/server/integrations/types"

const STOP: ActionRef = { id: "stop", label: "Stop playback", icon: "stop", confirm: "Stop it?" }
const PAUSE: ActionRef = { id: "pause", label: "Pause", icon: "pause" }
const UNPAUSE: ActionRef = { id: "unpause", label: "Resume", icon: "play" }
const MESSAGE: ActionRef = { id: "message", label: "Send a message", icon: "send", input: { kind: "text", label: "Message on the screen", max: 200, placeholder: "Dinner is ready" } }
const SCAN: ActionRef = { id: "scan", label: "Scan libraries", icon: "scan", confirm: "Scan all?" }

const pad = (n: number) => String(n).padStart(2, "0")
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  return h ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`
}

function streamsData(items: Item[], o: ViewOptions): ServiceData {
  return {
    stats: [{ label: "Playing", value: String(items.length) }],
    items: items.slice(0, o.limit),
    more: Math.max(0, items.length - o.limit),
    empty: "Nobody is watching or listening right now.",
  }
}

// --- Jellyfin and Emby (the same API) ----------------------------------------------------------

function mbAdapter(kind: "Jellyfin" | "Emby"): Adapter {
  // Jellyfin 10.11 accepts only the Authorization header; Emby uses X-Emby-Token (and /emby/…).
  const auth = (c: Connection): Record<string, string> =>
    kind === "Jellyfin"
      ? { authorization: `MediaBrowser Client="Specula", Device="Specula", DeviceId="specula-${c.id}", Version="${pkg.version}", Token="${c.apiKey.replace(/["\\\r\n]/g, "")}"` }
      : { "x-emby-token": c.apiKey }
  const p = (path: string) => (kind === "Emby" ? `/emby${path}` : path)
  const get = (c: Connection, path: string, query?: Record<string, string | number>) => getJson(c, p(path), { headers: auth(c), query }, kind)
  /** A session that is playing right now; buttons act on nothing else. */
  const session = async (c: Connection, id: string) => {
    const s = arr(await get(c, "/Sessions", { activeWithinSeconds: 960 })).find((x) => str(x.Id, 64).toLowerCase() === id.toLowerCase() && x.NowPlayingItem)
    if (!s) throw new ServiceError("That stream has ended.")
    return s
  }

  return {
    async test(c) {
      const info = obj(await get(c, "/System/Info"))
      if (!str(info.Version)) throw new ServiceError(`That doesn't look like ${kind}.`)
      const product = str(info.ProductName)
      if (product && !product.toLowerCase().includes(kind.toLowerCase()))
        throw new ServiceError(`That address is ${product}, not ${kind}. Pick the other service.`)
      return `${kind} ${str(info.Version, 40)} (${str(info.ServerName, 60)})`
    },
    actions: {
      scan: {
        views: ["library"],
        target: false,
        async run(c) {
          const r = await request(c, p("/Library/Refresh"), { method: "POST", headers: auth(c) })
          if (r.status === 403 || r.status === 401) throw new ServiceError(`${kind} denied it: scanning needs an administrator's API key.`, r.status)
          expectOk(r, kind)
          return "Library scan started."
        },
      },
      ...Object.fromEntries(
        (
          [
            ["stop", "/Playing/Stop", "Stopped."],
            ["pause", "/Playing/Pause", "Paused."],
            ["unpause", "/Playing/Unpause", "Playing again."],
          ] as const
        ).map(([id, path, msg]) => [
          id,
          {
            views: ["streams"],
            target: true,
            targetPattern: /^[0-9a-f]{32}$/i,
            async run(c: Connection, target: string | undefined) {
              await session(c, target!)
              expectOk(await request(c, p(`/Sessions/${target}${path}`), { method: "POST", headers: auth(c) }), kind)
              return msg
            },
          },
        ]),
      ),
      message: {
        views: ["streams"],
        target: true,
        targetPattern: /^[0-9a-f]{32}$/i,
        value: { kind: "text", max: 200 },
        async run(c, target, _o, v) {
          await session(c, target!)
          expectOk(await request(c, p(`/Sessions/${target}/Message`), { method: "POST", headers: auth(c), json: { Header: "Specula", Text: String(v), TimeoutMs: 15000 } }), kind)
          return "Message sent."
        },
      },
    },
    views: {
      async streams(c, o) {
        const sessions = arr(await get(c, "/Sessions", { activeWithinSeconds: 960 }))
        const items: Item[] = sessions
          .filter((s) => s.NowPlayingItem)
          .map((s) => {
            const it = obj(s.NowPlayingItem)
            const ps = obj(s.PlayState)
            const runtime = num(it.RunTimeTicks) / 10_000
            const pos = num(ps.PositionTicks) / 10_000
            const episode = str(it.Type) === "Episode" && it.SeriesName
            const audio = str(it.Type) === "Audio"
            const code = episode && it.ParentIndexNumber != null ? `S${pad(num(it.ParentIndexNumber))}E${pad(num(it.IndexNumber))} · ` : ""
            return {
              id: str(s.Id, 64),
              title: episode ? str(it.SeriesName) : str(it.Name) || "(unknown)",
              subtitle: episode ? `${code}${str(it.Name)}` : audio ? [arr<string>(it.Artists).join(", "), str(it.Album)].filter(Boolean).join(" · ") : str(it.ProductionYear) || undefined,
              tone: ps.IsPaused === true ? "idle" : "busy",
              state: ps.IsPaused === true ? "Paused" : "Playing",
              progress: runtime > 0 ? Math.round((pos / runtime) * 1000) / 10 : undefined,
              meta: [str(s.UserName, 60), [str(s.Client, 40), str(s.DeviceName, 40)].filter(Boolean).join(" on "), str(ps.PlayMethod) === "Transcode" ? "Transcoding" : "", runtime > 0 ? `${clock(pos)} / ${clock(runtime)}` : ""].filter(Boolean),
              actions: /^[0-9a-f]{32}$/i.test(str(s.Id)) ? [ps.IsPaused === true ? UNPAUSE : PAUSE, STOP, ...(s.SupportsRemoteControl === false ? [] : [MESSAGE])] : undefined,
            } satisfies Item
          })
        return streamsData(items, o)
      },
      async library(c) {
        const n = obj(await get(c, "/Items/Counts"))
        const stats: Stat[] = (
          [
            ["Movies", n.MovieCount],
            ["Series", n.SeriesCount],
            ["Episodes", n.EpisodeCount],
            ["Albums", n.AlbumCount],
            ["Songs", n.SongCount],
            ["Books", n.BookCount],
          ] as const
        )
          .filter(([, v]) => num(v) > 0)
          .map(([label, v]) => ({ label, value: num(v).toLocaleString("en-US") }))
        return { stats, empty: stats.length ? undefined : "The library is empty.", actions: [SCAN] }
      },
    },
  }
}

// --- Plex ---------------------------------------------------------------------------------------

const plexHeaders = (c: Connection) => ({ "x-plex-token": c.apiKey, "x-plex-client-identifier": `specula-${c.id}`, "x-plex-product": "Specula" })
const plexGet = (c: Connection, path: string, query?: Record<string, string | number>) => getJson(c, path, { headers: plexHeaders(c), query }, "Plex")

const PLEX_SESSION = /^[\w-]{1,64}$/

const plex: Adapter = {
  async test(c) {
    const mc = obj(obj(await plexGet(c, "/identity")).MediaContainer)
    if (!str(mc.machineIdentifier)) throw new ServiceError("That doesn't look like a Plex Media Server.")
    // /identity answers without a token: check the token where it's needed.
    await plexGet(c, "/library/sections")
    return `Plex ${str(mc.version, 40)}`
  },
  views: {
    async streams(c, o) {
      const mc = obj(obj(await plexGet(c, "/status/sessions")).MediaContainer)
      const items: Item[] = arr(mc.Metadata).map((m) => {
        const player = obj(m.Player)
        const duration = num(m.duration)
        const offset = num(m.viewOffset)
        const type = str(m.type)
        const paused = str(player.state) === "paused"
        return {
          id: str(obj(m.Session).id, 64) || str(m.sessionKey, 64) || str(m.ratingKey, 64),
          title: type === "episode" ? str(m.grandparentTitle) : type === "track" ? str(m.title) : str(m.title) || "(unknown)",
          subtitle:
            type === "episode"
              ? `S${pad(num(m.parentIndex))}E${pad(num(m.index))} · ${str(m.title)}`
              : type === "track"
                ? [str(m.grandparentTitle), str(m.parentTitle)].filter(Boolean).join(" · ")
                : str(m.year) || undefined,
          tone: paused ? "idle" : "busy",
          state: paused ? "Paused" : "Playing",
          progress: duration > 0 ? Math.round((offset / duration) * 1000) / 10 : undefined,
          meta: [str(obj(m.User).title, 60), [str(player.product, 40), str(player.title, 40)].filter(Boolean).join(" on "), duration > 0 ? `${clock(offset)} / ${clock(duration)}` : ""].filter(Boolean),
          // Ending a stream needs the session id (and Plex Pass).
          actions: PLEX_SESSION.test(str(obj(m.Session).id)) ? [STOP] : undefined,
        }
      })
      return streamsData(items, o)
    },
    async library(c) {
      const sections = arr(obj(obj(await plexGet(c, "/library/sections")).MediaContainer).Directory).slice(0, 20)
      const stats: Stat[] = await Promise.all(
        sections.map(async (s) => {
          const key = str(s.key, 20)
          if (!/^\d+$/.test(key)) return { label: str(s.title, 40), value: "–" }
          const mc = obj(obj(await plexGet(c, `/library/sections/${key}/all`, { "X-Plex-Container-Start": 0, "X-Plex-Container-Size": 0 })).MediaContainer)
          return { label: str(s.title, 40), value: num(mc.totalSize, num(mc.size)).toLocaleString("en-US") }
        }),
      )
      return { stats, empty: stats.length ? undefined : "No libraries yet.", actions: [SCAN] }
    },
  },
  actions: {
    scan: {
      views: ["library"],
      target: false,
      async run(c) {
        const sections = arr(obj(obj(await plexGet(c, "/library/sections")).MediaContainer).Directory)
          .map((s) => str(s.key, 20))
          .filter((k) => /^\d+$/.test(k))
          .slice(0, 50)
        for (const key of sections) expectOk(await request(c, `/library/sections/${key}/refresh`, { headers: plexHeaders(c) }), "Plex")
        return `Scanning ${sections.length} librar${sections.length === 1 ? "y" : "ies"}.`
      },
    },
    stop: {
      views: ["streams"],
      target: true,
      targetPattern: PLEX_SESSION,
      async run(c, target) {
        const mc = obj(obj(await plexGet(c, "/status/sessions")).MediaContainer)
        if (!arr(mc.Metadata).some((m) => str(obj(m.Session).id) === target)) throw new ServiceError("That stream has ended.")
        const r = await request(c, "/status/sessions/terminate", { headers: plexHeaders(c), query: { sessionId: target!, reason: "Stopped from the dashboard." } })
        if (r.status === 401 || r.status === 403) throw new ServiceError("Plex refused: ending streams needs Plex Pass and the server owner's token.", r.status)
        expectOk(r, "Plex")
        return "Stopped."
      },
    },
  },
}

export const MEDIA_ADAPTERS = { jellyfin: mbAdapter("Jellyfin"), emby: mbAdapter("Emby"), plex }
