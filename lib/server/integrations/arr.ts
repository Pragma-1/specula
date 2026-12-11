import type { ActionRef, CalEvent, Item, ServiceData, Tone } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes } from "@/lib/utils"
import { ServiceError, arr, expectOk, getJson, iso, num, obj, request, str } from "@/lib/server/integrations/http"
import type { ActionDef, Adapter, ViewOptions } from "@/lib/server/integrations/types"

type Flavor = {
  app: "Sonarr" | "Radarr" | "Lidarr" | "Readarr"
  api: "/api/v3" | "/api/v1"
  /** Query flags that make the answers carry the series/movie/artist/author. */
  calendarInclude: Record<string, string>
  queueInclude: Record<string, string>
  missingInclude: Record<string, string>
  searchMissing: string
  /** Search for one missing entry: the command and the name of its id list. */
  searchOne: { name: string; ids: string }
  /** Refresh and rescan everything. */
  refreshAll: string
  label: (r: Record<string, unknown>) => { title: string; subtitle?: string; image?: string }
  /** When an upcoming entry comes out, and whether it is already there. */
  release: (r: Record<string, unknown>, from: number) => { when?: string; dateOnly: boolean; kind?: string; have: boolean }
}

const pad = (n: number) => String(n).padStart(2, "0")
const httpsImage = (images: unknown, type = "poster"): string | undefined => {
  const img = arr(images).find((i) => i.coverType === type)
  const url = str(img?.remoteUrl, 1000)
  return /^https:\/\//.test(url) ? url : undefined
}

const FLAVORS: Record<"sonarr" | "radarr" | "lidarr" | "readarr", Flavor> = {
  sonarr: {
    app: "Sonarr",
    searchOne: { name: "EpisodeSearch", ids: "episodeIds" },
    refreshAll: "RefreshSeries",
    api: "/api/v3",
    calendarInclude: { includeSeries: "true" },
    queueInclude: { includeSeries: "true", includeEpisode: "true" },
    missingInclude: { includeSeries: "true" },
    searchMissing: "MissingEpisodeSearch",
    label: (r) => {
      const series = obj(r.series)
      const ep = obj(r.episode)
      const season = num(r.seasonNumber, num(ep.seasonNumber, -1))
      const number = num(r.episodeNumber, num(ep.episodeNumber, -1))
      const code = season >= 0 && number >= 0 ? `S${pad(season)}E${pad(number)}` : ""
      const epTitle = str(r.episodeTitle) || str(ep.title) || (r.series ? str(r.title) : "")
      return {
        title: str(series.title) || str(r.title) || "(unknown series)",
        subtitle: [code, epTitle].filter(Boolean).join(" · ") || undefined,
        image: httpsImage(series.images),
      }
    },
    release: (r) => ({ when: iso(r.airDateUtc), dateOnly: false, have: r.hasFile === true }),
  },
  radarr: {
    app: "Radarr",
    searchOne: { name: "MoviesSearch", ids: "movieIds" },
    refreshAll: "RefreshMovie",
    api: "/api/v3",
    calendarInclude: {},
    queueInclude: { includeMovie: "true" },
    missingInclude: {},
    searchMissing: "MissingMoviesSearch",
    label: (r) => {
      const m = r.movie ? obj(r.movie) : r
      const year = num(m.year)
      return { title: str(m.title) || str(r.title) || "(unknown movie)", subtitle: year ? String(year) : undefined, image: httpsImage(m.images) }
    },
    release: (r, from) => {
      // The first of the release dates that lies in the window.
      const dates = (
        [
          ["In cinemas", r.inCinemas],
          ["Digital release", r.digitalRelease],
          ["Physical release", r.physicalRelease],
        ] as const
      )
        .map(([kind, v]) => ({ kind, when: iso(v) }))
        .filter((d): d is { kind: "In cinemas" | "Digital release" | "Physical release"; when: string } => !!d.when && Date.parse(d.when) >= from - 86_400_000)
        .sort((a, b) => Date.parse(a.when) - Date.parse(b.when))
      return { when: dates[0]?.when, kind: dates[0]?.kind, dateOnly: true, have: r.hasFile === true }
    },
  },
  lidarr: {
    app: "Lidarr",
    searchOne: { name: "AlbumSearch", ids: "albumIds" },
    refreshAll: "RefreshArtist",
    api: "/api/v1",
    calendarInclude: { includeArtist: "true" },
    queueInclude: { includeArtist: "true", includeAlbum: "true" },
    missingInclude: { includeArtist: "true" },
    searchMissing: "MissingAlbumSearch",
    label: (r) => {
      const album = r.album ? obj(r.album) : r
      const artist = obj(r.artist ?? album.artist)
      return { title: str(album.title) || str(r.title) || "(unknown album)", subtitle: str(artist.artistName) || undefined, image: httpsImage(album.images, "cover") }
    },
    release: (r) => ({ when: iso(r.releaseDate), dateOnly: true, have: num(obj(r.statistics).percentOfTracks) >= 100 }),
  },
  readarr: {
    app: "Readarr",
    searchOne: { name: "BookSearch", ids: "bookIds" },
    refreshAll: "RefreshAuthor",
    api: "/api/v1",
    calendarInclude: { includeAuthor: "true" },
    queueInclude: { includeAuthor: "true", includeBook: "true" },
    missingInclude: { includeAuthor: "true" },
    searchMissing: "MissingBookSearch",
    label: (r) => {
      const book = r.book ? obj(r.book) : r
      const author = obj(r.author ?? book.author)
      return { title: str(book.title) || str(r.title) || "(unknown book)", subtitle: str(author.authorName) || undefined, image: httpsImage(book.images, "cover") }
    },
    release: (r) => ({ when: iso(r.releaseDate), dateOnly: true, have: num(obj(r.statistics).bookFileCount) > 0 }),
  },
}

const key = (c: Connection) => ({ "x-api-key": c.apiKey })

async function status(c: Connection, api: string, expected: string): Promise<string> {
  const s = obj(await getJson(c, `${api}/system/status`, { headers: key(c) }, expected))
  const app = str(s.appName, 40)
  if (!app) throw new ServiceError(`That doesn't look like ${expected}.`)
  if (app.toLowerCase() !== expected.toLowerCase()) throw new ServiceError(`That address is ${app}, not ${expected}. Pick ${app} as the service.`)
  return `${app} ${str(s.version, 40)}`
}

const command = (f: { api: string; app: string }, name: string, message: string, views = ["upcoming", "queue", "missing"]): ActionDef => ({
  views,
  target: false,
  run: async (c) => {
    expectOk(await request(c, `${f.api}/command`, { json: { name }, headers: key(c) }), f.app)
    return message
  },
})

const REFRESH: ActionRef = { id: "refresh-all", label: "Refresh and rescan", icon: "scan", confirm: "Rescan all?" }
const BACKUP: ActionRef = { id: "backup", label: "Back up now", icon: "archive" }
const SEARCH_ONE: ActionRef = { id: "search", label: "Search", icon: "search" }

const RSS: ActionRef = { id: "rss-sync", label: "RSS sync", icon: "refresh" }
const SEARCH: ActionRef = { id: "search-missing", label: "Search missing", icon: "search", confirm: "Search for every missing item now? This can send many requests to your indexers." }

function arrAdapter(f: Flavor): Adapter {
  const tag = (r: Record<string, unknown>): { tone: Tone; state: string } => {
    const tracked = str(r.trackedDownloadStatus)
    const state = str(r.trackedDownloadState)
    const st = str(r.status).toLowerCase()
    if (tracked === "error" || st === "failed" || state === "failed" || state === "failedPending") return { tone: "down", state: "Failed" }
    if (tracked === "warning" || st === "warning") return { tone: "warn", state: state === "importPending" || state === "importBlocked" ? "Can't import" : "Warning" }
    if (state === "importing" || state === "importPending") return { tone: "busy", state: "Importing" }
    if (st === "paused") return { tone: "idle", state: "Paused" }
    if (st === "queued" || st === "delay") return { tone: "idle", state: st === "delay" ? "Delayed" : "Queued" }
    if (st === "completed") return { tone: "ok", state: "Completed" }
    return { tone: "busy", state: "Downloading" }
  }

  const views: Adapter["views"] = {
    async upcoming(c, o): Promise<ServiceData> {
      const from = Date.now()
      const start = new Date(from - 86_400_000).toISOString()
      const end = new Date(from + 30 * 86_400_000).toISOString()
      const list = arr(await getJson(c, `${f.api}/calendar`, { headers: key(c), query: { start, end, unmonitored: "false", ...f.calendarInclude } }, f.app))
      const items: Item[] = []
      for (const r of list) {
        const rel = f.release(r, from)
        if (!rel.when) continue
        const l = f.label(r)
        items.push({
          id: String(num(r.id)),
          ...l,
          subtitle: [l.subtitle, rel.kind].filter(Boolean).join(" · ") || undefined,
          when: rel.when,
          dateOnly: rel.dateOnly,
          tone: rel.have ? "ok" : Date.parse(rel.when) < from ? "warn" : "idle",
          state: rel.have ? "Downloaded" : Date.parse(rel.when) < from ? "Missing" : "Upcoming",
        })
      }
      items.sort((a, b) => Date.parse(a.when!) - Date.parse(b.when!))
      return { items: items.slice(0, o.limit), more: Math.max(0, items.length - o.limit), empty: "Nothing coming out in the next 30 days.", actions: [RSS, SEARCH, REFRESH, BACKUP] }
    },
    async queue(c, o): Promise<ServiceData> {
      const q = obj(await getJson(c, `${f.api}/queue`, { headers: key(c), query: { page: 1, pageSize: o.limit, ...f.queueInclude } }, f.app))
      const items: Item[] = arr(q.records).map((r) => {
        const l = f.label(r)
        const size = num(r.size)
        const left = num(r.sizeleft)
        const t = tag(r)
        const timeleft = str(r.timeleft, 20)
        return {
          id: String(num(r.id)),
          title: l.title,
          subtitle: l.subtitle,
          image: l.image,
          ...t,
          progress: size > 0 ? Math.round(((size - left) / size) * 1000) / 10 : undefined,
          meta: [size > 0 ? formatBytes(size) : "", t.state === "Downloading" && timeleft && timeleft !== "00:00:00" ? `${timeleft} left` : "", str(r.downloadClient, 40)].filter(Boolean),
        }
      })
      return { stats: [{ label: "In queue", value: String(num(q.totalRecords, items.length)) }], items, more: Math.max(0, num(q.totalRecords) - items.length), empty: "The queue is empty.", actions: [RSS, REFRESH, BACKUP] }
    },
    async missing(c, o): Promise<ServiceData> {
      const q = obj(await getJson(c, `${f.api}/wanted/missing`, { headers: key(c), query: { page: 1, pageSize: o.limit, monitored: "true", ...f.missingInclude } }, f.app))
      const from = Date.now()
      const items: Item[] = arr(q.records).map((r) => {
        const l = f.label(r)
        const rel = f.release(r, 0)
        return { id: String(num(r.id)), ...l, when: rel.when, dateOnly: rel.dateOnly, tone: "warn", state: rel.when && Date.parse(rel.when) > from ? "Not out yet" : "Missing", actions: [SEARCH_ONE] }
      })
      return { stats: [{ label: "Missing", value: String(num(q.totalRecords, items.length)), tone: num(q.totalRecords) > 0 ? "warn" : "ok" }], items, more: Math.max(0, num(q.totalRecords) - items.length), empty: "Nothing is missing.", actions: [SEARCH, REFRESH, BACKUP] }
    },
  }

  return {
    test: (c) => status(c, f.api, f.app),
    views,
    actions: {
      "rss-sync": command(f, "RssSync", "RSS sync started."),
      "search-missing": command(f, f.searchMissing, "Search for missing items started."),
      "refresh-all": command(f, f.refreshAll, "Refresh and rescan started."),
      backup: command(f, "Backup", `${f.app} is making a backup (System → Backup).`),
      search: {
        views: ["missing"],
        target: true,
        targetPattern: /^\d{1,10}$/,
        async run(c, target) {
          expectOk(await request(c, `${f.api}/command`, { json: { name: f.searchOne.name, [f.searchOne.ids]: [Number(target)] }, headers: key(c) }), f.app)
          return "Search started."
        },
      },
    },
  }
}

// --- Prowlarr ----------------------------------------------------------------------------------

const prowlarr: Adapter = {
  test: (c) => status(c, "/api/v1", "Prowlarr"),
  views: {
    async indexers(c, o): Promise<ServiceData> {
      const [list, statuses] = await Promise.all([
        getJson(c, "/api/v1/indexer", { headers: key(c) }, "Prowlarr"),
        getJson(c, "/api/v1/indexerstatus", { headers: key(c) }, "Prowlarr"),
      ])
      const failing = new Map(arr(statuses).map((s) => [num(s.indexerId), s]))
      const now = Date.now()
      const items: Item[] = arr(list).map((i) => {
        const s = failing.get(num(i.id))
        const until = s ? Date.parse(str(s.disabledTill)) : NaN
        const broken = !!s && (Number.isNaN(until) || until > now)
        return {
          id: String(num(i.id)),
          title: str(i.name) || "(unnamed)",
          subtitle: [str(i.protocol), str(i.privacy)].filter(Boolean).join(" · ") || undefined,
          tone: i.enable === false ? "idle" : broken ? "down" : "ok",
          state: i.enable === false ? "Disabled" : broken ? "Failing" : "OK",
        }
      })
      items.sort((a, b) => ["down", "idle", "ok"].indexOf(a.tone!) - ["down", "idle", "ok"].indexOf(b.tone!) || a.title.localeCompare(b.title))
      const bad = items.filter((i) => i.tone === "down").length
      return {
        stats: [
          { label: "Indexers", value: String(items.length) },
          { label: "Failing", value: String(bad), tone: bad ? "down" : "ok" },
        ],
        items: items.slice(0, o.limit),
        more: Math.max(0, items.length - o.limit),
        empty: "No indexers yet.",
        actions: [{ id: "test-all", label: "Test all", icon: "test" }, { id: "sync-apps", label: "Sync to apps", icon: "refresh" }, BACKUP],
      }
    },
  },
  actions: {
    "sync-apps": command({ api: "/api/v1", app: "Prowlarr" }, "ApplicationIndexerSync", "Indexers are being synced to your apps.", ["indexers"]),
    backup: command({ api: "/api/v1", app: "Prowlarr" }, "Backup", "Prowlarr is making a backup (System → Backup).", ["indexers"]),
    "test-all": {
      views: ["indexers"],
      target: false,
      run: async (c) => {
        // Answers 400 when an indexer fails, with the same list.
        const r = await request(c, "/api/v1/indexer/testall", { method: "POST", json: {}, headers: key(c), timeoutMs: 60_000 })
        if (r.status !== 200 && r.status !== 400) expectOk(r, "Prowlarr")
        const results = arr(r.json())
        const ok = results.filter((x) => x.isValid === true).length
        return results.length ? `${ok} of ${results.length} indexers passed.` : "Test finished."
      },
    },
  },
}

// --- Seerr (Overseerr, Jellyseerr) ---------------------------------------------------------------

const titles = new Map<string, { at: number; title: string; year?: string; poster?: string }>()

async function mediaTitle(c: Connection, type: string, tmdbId: number) {
  const k = `${c.id}:${type}:${tmdbId}`
  const hit = titles.get(k)
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit
  let entry: { at: number; title: string; year?: string; poster?: string } = { at: Date.now(), title: `TMDB ${tmdbId}` }
  try {
    const m = obj(await getJson(c, `/api/v1/${type === "tv" ? "tv" : "movie"}/${tmdbId}`, { headers: key(c) }, "Seerr"))
    const date = str(m.releaseDate || m.firstAirDate, 20)
    const poster = str(m.posterPath, 200)
    entry = {
      at: Date.now(),
      title: str(m.title || m.name) || entry.title,
      year: date.slice(0, 4) || undefined,
      poster: /^\/[\w.-]+$/.test(poster) ? `https://image.tmdb.org/t/p/w92${poster}` : undefined,
    }
  } catch {
    entry.at = Date.now() - 23 * 3600_000 // try again in an hour
  }
  if (titles.size > 5000) titles.clear()
  titles.set(k, entry)
  return entry
}

const REQUEST_STATE: Record<number, [Tone, string]> = { 1: ["warn", "Waiting"], 2: ["ok", "Approved"], 3: ["down", "Declined"], 4: ["down", "Failed"], 5: ["ok", "Completed"] }

async function requests(c: Connection, o: ViewOptions, filter: "pending" | "all"): Promise<ServiceData> {
  const [list, count] = await Promise.all([
    getJson(c, "/api/v1/request", { headers: key(c), query: { take: o.limit, skip: 0, sort: "added", filter } }, "Seerr"),
    getJson(c, "/api/v1/request/count", { headers: key(c) }, "Seerr"),
  ])
  const page = obj(list)
  const counts = obj(count)
  const results = arr(page.results)
  const items: Item[] = await Promise.all(
    results.map(async (r) => {
      const media = obj(r.media)
      const type = str(r.type || media.mediaType) === "tv" ? "tv" : "movie"
      const info = await mediaTitle(c, type, num(media.tmdbId))
      const [tone, state] = REQUEST_STATE[num(r.status)] ?? (["idle", "Unknown"] as [Tone, string])
      const seasons = arr(r.seasons).map((s) => num(s.seasonNumber)).filter((n) => n > 0)
      const pending = num(r.status) === 1
      return {
        id: String(num(r.id)),
        title: info.title,
        subtitle: [
          type === "tv" ? (seasons.length ? `Season ${seasons.join(", ")}` : "Series") : info.year,
          r.is4k === true ? "4K" : "",
          `by ${str(obj(r.requestedBy).displayName, 60) || "someone"}`,
        ]
          .filter(Boolean)
          .join(" · "),
        image: info.poster,
        tone,
        state,
        when: iso(r.createdAt),
        actions: pending
          ? [
              { id: "approve", label: "Approve", icon: "check" },
              { id: "decline", label: "Decline", icon: "x", confirm: `Decline the request for “${info.title}”?` },
            ]
          : undefined,
      } satisfies Item
    }),
  )
  return {
    stats: [
      { label: "Waiting", value: String(num(counts.pending)), tone: num(counts.pending) > 0 ? "warn" : "ok" },
      { label: "Processing", value: String(num(counts.processing)) },
      { label: "Total", value: String(num(counts.total)) },
    ],
    items,
    more: Math.max(0, num(obj(page.pageInfo).results) - items.length),
    empty: filter === "pending" ? "No requests are waiting." : "No requests yet.",
  }
}

const seerrAction = (verb: "approve" | "decline"): ActionDef => ({
  views: ["pending", "requests"],
  target: true,
  targetPattern: /^\d{1,10}$/,
  run: async (c, t) => {
    expectOk(await request(c, `/api/v1/request/${t}/${verb}`, { method: "POST", json: {}, headers: key(c) }), "Seerr")
    return verb === "approve" ? "Request approved." : "Request declined."
  },
})

const seerr: Adapter = {
  async test(c) {
    const s = obj(await getJson(c, "/api/v1/status", {}, "Seerr"))
    if (!str(s.version)) throw new ServiceError("That doesn't look like Seerr, Overseerr or Jellyseerr.")
    // /status needs no key; this does.
    await getJson(c, "/api/v1/request/count", { headers: key(c) }, "Seerr")
    return `Seerr-compatible ${str(s.version, 40)}`
  },
  views: {
    pending: (c, o) => requests(c, o, "pending"),
    requests: (c, o) => requests(c, o, "all"),
  },
  actions: { approve: seerrAction("approve"), decline: seerrAction("decline") },
}

export const ARR_ADAPTERS = {
  sonarr: arrAdapter(FLAVORS.sonarr),
  radarr: arrAdapter(FLAVORS.radarr),
  lidarr: arrAdapter(FLAVORS.lidarr),
  readarr: arrAdapter(FLAVORS.readarr),
  prowlarr,
  seerr,
}

/**
 * Releases between two instants, for the calendar block. Radarr's three dates (cinema, digital,
 * physical) each become an entry; days without a time stay whole days.
 */
export async function arrEvents(c: Connection, from: number, to: number): Promise<CalEvent[]> {
  if (c.service !== "sonarr" && c.service !== "radarr" && c.service !== "lidarr" && c.service !== "readarr") return []
  const f = FLAVORS[c.service]
  const list = arr(
    await getJson(c, `${f.api}/calendar`, { headers: key(c), query: { start: new Date(from).toISOString(), end: new Date(to).toISOString(), unmonitored: "false", ...f.calendarInclude } }, f.app),
  )
  const out: CalEvent[] = []
  for (const r of list.slice(0, 1000)) {
    const l = f.label(r)
    const have = r.hasFile === true
    const dates: Array<{ when?: string; dateOnly: boolean; kind?: string; have: boolean }> =
      c.service === "radarr"
        ? (
            [
              ["In cinemas", r.inCinemas],
              ["Digital release", r.digitalRelease],
              ["Physical release", r.physicalRelease],
            ] as const
          ).map(([kind, v]) => ({ when: iso(v), dateOnly: true, kind, have }))
        : [f.release(r, from)]
    for (const d of dates) {
      if (!d.when) continue
      const t = Date.parse(d.when)
      if (t < from - 86_400_000 || t >= to + 86_400_000) continue
      out.push({
        ...(d.dateOnly ? { day: d.when.slice(0, 10) } : { start: d.when }),
        title: l.title.slice(0, 200),
        detail: [l.subtitle, d.kind].filter(Boolean).join(" · ").slice(0, 200) || undefined,
        source: c.name,
        tone: d.have ? "ok" : t < Date.now() ? "warn" : "idle",
      })
    }
  }
  return out
}
