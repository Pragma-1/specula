import type { ActionRef, Item, ServiceData } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes, formatDuration } from "@/lib/utils"
import { ServiceError, arr, basicAuth, expectOk, iso, num, obj, request, str } from "@/lib/server/integrations/http"
import { bearer, cap, getAny, getObj, header, listData, plural } from "@/lib/server/integrations/kit"
import { DOWNLOAD_ORDER, eta, sessionStore, speed, type Adapter } from "@/lib/server/integrations/types"

const PAUSE: ActionRef = { id: "pause", label: "Pause", icon: "pause" }
const RESUME: ActionRef = { id: "resume", label: "Resume", icon: "play" }

// --- aria2 (JSON-RPC, optional secret) ------------------------------------------------------------

async function aria(c: Connection, method: string, params: unknown[] = []): Promise<unknown> {
  const p = c.apiKey.trim() ? [`token:${c.apiKey.trim()}`, ...params] : params
  const path = /\/jsonrpc$/.test(new URL(c.url).pathname) ? "" : "/jsonrpc"
  const r = await request(c, path, { json: { jsonrpc: "2.0", id: "specula", method, params: p } })
  const body = obj((() => { try { return r.json() } catch { return {} } })())
  if (body.error) {
    const msg = str(obj(body.error).message, 160)
    throw new ServiceError(/unauthorized/i.test(msg) ? "aria2 refused the RPC secret." : `aria2: ${msg || "request failed"}`, /unauthorized/i.test(msg) ? 401 : undefined)
  }
  expectOk(r, "aria2")
  return body.result
}
const GID = /^[0-9a-f]{16}$/
const KEYS = ["gid", "status", "totalLength", "completedLength", "downloadSpeed", "uploadSpeed", "files", "bittorrent", "errorMessage"]

const aria2: Adapter = {
  async test(c) {
    return `aria2 ${str(obj(await aria(c, "aria2.getVersion")).version, 20)}`
  },
  views: {
    async downloads(c, o) {
      const [stat, active, waiting, stopped] = await Promise.all([
        aria(c, "aria2.getGlobalStat"),
        aria(c, "aria2.tellActive", [KEYS]),
        aria(c, "aria2.tellWaiting", [0, 50, KEYS]),
        aria(c, "aria2.tellStopped", [0, 20, KEYS]),
      ])
      const g = obj(stat)
      const items: Item[] = [...arr(active), ...arr(waiting), ...arr(stopped)].map((d) => {
        const total = num(d.totalLength)
        const done = num(d.completedLength)
        const st = str(d.status)
        const name = str(obj(obj(d.bittorrent).info).name, 200) || str(arr(d.files)[0]?.path, 300).split("/").pop() || str(d.gid)
        const tone = st === "active" ? "busy" : st === "error" ? "down" : st === "complete" ? "ok" : "idle"
        return {
          id: str(d.gid, 16),
          title: name,
          tone,
          state: st === "error" ? "Error" : cap(st),
          progress: total > 0 ? Math.round((done / total) * 1000) / 10 : undefined,
          meta: [total ? formatBytes(total) : "", num(d.downloadSpeed) > 0 ? `↓ ${speed(num(d.downloadSpeed))}` : "", st === "active" && num(d.downloadSpeed) > 0 ? eta((total - done) / num(d.downloadSpeed)) : "", st === "error" ? str(d.errorMessage, 120) : ""].filter(Boolean),
          actions: GID.test(str(d.gid)) ? (st === "active" || st === "waiting" ? [PAUSE] : st === "paused" ? [RESUME] : undefined) : undefined,
        } satisfies Item
      })
      items.sort((a, b) => (DOWNLOAD_ORDER[a.tone ?? "idle"] ?? 2) - (DOWNLOAD_ORDER[b.tone ?? "idle"] ?? 2))
      return {
        ...listData(items, o, [
          { label: "Down", value: speed(num(g.downloadSpeed)) },
          { label: "Up", value: speed(num(g.uploadSpeed)) },
          { label: "Active", value: String(num(g.numActive)) },
          { label: "Waiting", value: String(num(g.numWaiting)) },
        ], "Nothing in the queue."),
        actions: [{ id: "pause-all", label: "Pause all", icon: "pause" }, { id: "resume-all", label: "Resume all", icon: "play" }],
      }
    },
  },
  actions: {
    pause: { views: ["downloads"], target: true, targetPattern: GID, run: async (c, t) => void (await aria(c, "aria2.pause", [t])) },
    resume: { views: ["downloads"], target: true, targetPattern: GID, run: async (c, t) => void (await aria(c, "aria2.unpause", [t])) },
    "pause-all": { views: ["downloads"], target: false, run: async (c) => void (await aria(c, "aria2.pauseAll")) },
    "resume-all": { views: ["downloads"], target: false, run: async (c) => void (await aria(c, "aria2.unpauseAll")) },
  },
}

// --- slskd ------------------------------------------------------------------------------------------

const slskdKey = header("x-api-key")
const slskd: Adapter = {
  async test(c) {
    const a = await getObj(c, "/api/v0/application", { headers: slskdKey(c) }, "slskd")
    return `slskd ${str(obj(a.version).full, 40) || str(a.version, 40)}`.trim()
  },
  views: {
    async downloads(c, o) {
      const [app, users] = await Promise.all([getObj(c, "/api/v0/application", { headers: slskdKey(c) }, "slskd"), getAny(c, "/api/v0/transfers/downloads", { headers: slskdKey(c) }, "slskd")])
      const items: Item[] = []
      for (const u of arr(users))
        for (const d of arr(u.directories))
          for (const f of arr(d.files)) {
            const st = str(f.state, 60)
            const tone = /InProgress/.test(st) ? "busy" : /Errored|Rejected|Failed|TimedOut|Cancelled/.test(st) ? "down" : /Succeeded/.test(st) ? "ok" : "idle"
            items.push({ id: str(f.id, 64) || String(items.length), title: str(f.filename, 400).split(/[\\/]/).pop() || "file", subtitle: str(u.username, 60), tone, state: st.replace(/^Completed, /, "").replace(/([a-z])([A-Z])/g, "$1 $2"), progress: num(f.percentComplete), meta: [formatBytes(num(f.size)), num(f.averageSpeed) > 0 && tone === "busy" ? speed(num(f.averageSpeed)) : ""].filter(Boolean) })
          }
      items.sort((a, b) => (DOWNLOAD_ORDER[a.tone ?? "idle"] ?? 2) - (DOWNLOAD_ORDER[b.tone ?? "idle"] ?? 2))
      const server = obj(app.server)
      return listData(items, o, [
        { label: "Server", value: server.isLoggedIn === true ? "Connected" : str(server.state, 30) || "Disconnected", tone: server.isLoggedIn === true ? "ok" : "down" },
        { label: "Downloading", value: String(items.filter((i) => i.tone === "busy").length) },
      ], "No downloads.")
    },
  },
}

// --- Bazarr -----------------------------------------------------------------------------------------

const bazarrKey = header("x-api-key")
const bazarr: Adapter = {
  async test(c) {
    const s = obj((await getObj(c, "/api/system/status", { headers: bazarrKey(c) }, "Bazarr")).data)
    if (!str(s.bazarr_version)) throw new ServiceError("That doesn't look like Bazarr.")
    return `Bazarr ${str(s.bazarr_version, 30)}`
  },
  views: {
    async wanted(c): Promise<ServiceData> {
      const b = await getObj(c, "/api/badges", { headers: bazarrKey(c) }, "Bazarr")
      return {
        stats: [
          { label: "Episodes missing subtitles", value: String(num(b.episodes)), tone: num(b.episodes) ? "warn" : "ok" },
          { label: "Movies missing subtitles", value: String(num(b.movies)), tone: num(b.movies) ? "warn" : "ok" },
          { label: "Providers down", value: String(num(b.providers)), tone: num(b.providers) ? "down" : "ok" },
          ...(num(b.status) ? [{ label: "Health issues", value: String(num(b.status)), tone: "down" as const }] : []),
        ],
      }
    },
  },
}

// --- autobrr ----------------------------------------------------------------------------------------

const autobrrKey = header("x-api-token")
const autobrr: Adapter = {
  async test(c) {
    const s = await getObj(c, "/api/release/stats", { headers: autobrrKey(c) }, "autobrr")
    if (s.total_count === undefined) throw new ServiceError("That doesn't look like autobrr.")
    return "autobrr"
  },
  views: {
    async stats(c, o) {
      const [s, irc] = await Promise.all([getObj(c, "/api/release/stats", { headers: autobrrKey(c) }, "autobrr"), getAny(c, "/api/irc", { headers: autobrrKey(c) }, "autobrr").catch(() => [])])
      const items: Item[] = arr(irc).map((n) => {
        const ok = n.enabled === false ? null : n.healthy !== false && n.connected !== false
        return { id: String(num(n.id)), title: str(n.name, 80) || str(n.server, 80), subtitle: str(n.server, 80) || undefined, tone: ok === null ? "idle" : ok ? "ok" : "down", state: ok === null ? "Disabled" : ok ? "Connected" : "Not connected" }
      })
      return listData(items, o, [
        { label: "Releases", value: String(num(s.total_count)) },
        { label: "Matched", value: String(num(s.filtered_count)) },
        { label: "Approved", value: String(num(s.push_approved_count)) },
        { label: "Rejected", value: String(num(s.push_rejected_count)) },
        ...(num(s.push_error_count) ? [{ label: "Errors", value: String(num(s.push_error_count)), tone: "down" as const }] : []),
      ], "No IRC networks.", true)
    },
  },
}

// --- Tdarr ------------------------------------------------------------------------------------------

const tdarrKey = header("x-api-key")
const tdarr: Adapter = {
  async test(c) {
    const s = await getObj(c, "/api/v2/status", { headers: tdarrKey(c) }, "Tdarr")
    if (!str(s.version)) throw new ServiceError("That doesn't look like Tdarr.")
    return `Tdarr ${str(s.version, 30)}`
  },
  views: {
    async stats(c): Promise<ServiceData> {
      const r = await request(c, "/api/v2/cruddb", { headers: tdarrKey(c), json: { data: { collection: "StatisticsJSONDB", mode: "getById", docID: "statistics", obj: {} } } })
      if (r.status === 401 || r.status === 403) throw new ServiceError("Tdarr refused the API key.", r.status)
      const s = obj(expectOk(r, "Tdarr").json())
      // Tables 1–3: transcodes (queued, done, failed); 4–6: health checks.
      return {
        stats: [
          { label: "Queued", value: String(num(s.table1Count) + num(s.table4Count)) },
          { label: "Processed", value: String(num(s.table2Count) + num(s.table5Count)) },
          { label: "Errored", value: String(num(s.table3Count) + num(s.table6Count)), tone: num(s.table3Count) + num(s.table6Count) ? "down" : "ok" },
          { label: "Saved", value: formatBytes(num(s.sizeDiff) * 1e9) },
          { label: "Files", value: num(s.totalFileCount).toLocaleString("en-US") },
        ],
      }
    },
  },
}

// --- Unmanic ----------------------------------------------------------------------------------------

const unmanic: Adapter = {
  async test(c) {
    const w = await getObj(c, "/unmanic/api/v2/workers/status", {}, "Unmanic")
    if (!Array.isArray(w.workers_status)) throw new ServiceError("That doesn't look like Unmanic.")
    return `Unmanic, ${plural(w.workers_status.length, "worker")}`
  },
  views: {
    async workers(c, o) {
      const [w, pending] = await Promise.all([getObj(c, "/unmanic/api/v2/workers/status", {}, "Unmanic"), getObj(c, "/unmanic/api/v2/pending/tasks", { json: { start: 0, length: 1 } }, "Unmanic")])
      const items: Item[] = arr(w.workers_status).map((x) => ({
        id: str(x.id, 40),
        title: str(x.name, 60) || `Worker ${str(x.id, 10)}`,
        subtitle: str(x.current_file, 300).split(/[\\/]/).pop() || undefined,
        tone: x.paused === true ? "idle" : x.idle === true ? "ok" : "busy",
        state: x.paused === true ? "Paused" : x.idle === true ? "Idle" : "Working",
      }))
      return listData(items, o, [
        { label: "Pending", value: String(num(pending.recordsTotal)) },
        { label: "Working", value: String(items.filter((i) => i.tone === "busy").length) },
      ], "No workers.")
    },
  },
}

// --- FileFlows --------------------------------------------------------------------------------------

const fileflowsKey = header("x-token")
const fileflows: Adapter = {
  async test(c) {
    await getObj(c, "/api/status", { headers: fileflowsKey(c) }, "FileFlows")
    return "FileFlows"
  },
  views: {
    async status(c): Promise<ServiceData> {
      const s = await getObj(c, "/api/status", { headers: fileflowsKey(c) }, "FileFlows")
      return {
        stats: [
          { label: "Queue", value: String(num(s.queue)) },
          { label: "Processing", value: String(num(s.processing)) },
          { label: "Processed", value: String(num(s.processed)) },
          ...(str(s.time) ? [{ label: "Time", value: str(s.time, 30) }] : []),
        ],
      }
    },
  },
}

// --- Maintainerr ------------------------------------------------------------------------------------

const maintainerr: Adapter = {
  async test(c) {
    const v = await getObj(c, "/api/app/status", {}, "Maintainerr").catch(() => ({}) as Record<string, unknown>)
    await getAny(c, "/api/collections", {}, "Maintainerr")
    return `Maintainerr ${str(v.version, 30)}`.trim()
  },
  views: {
    async collections(c, o) {
      const list = arr(await getAny(c, "/api/collections", {}, "Maintainerr"))
      const items: Item[] = list.map((x) => ({
        id: String(num(x.id)),
        title: str(x.title, 120),
        subtitle: str(x.description, 160) || undefined,
        tone: x.isActive === false ? "idle" : arr(x.media).length ? "warn" : "ok",
        state: x.isActive === false ? "Off" : plural(arr(x.media).length, "item"),
        meta: [num(x.deleteAfterDays) ? `deleted after ${num(x.deleteAfterDays)} days` : ""].filter(Boolean),
      }))
      return listData(items, o, [{ label: "In collections", value: String(list.reduce((n, x) => n + arr(x.media).length, 0)) }], "No collections.")
    },
  },
}

// --- Tube Archivist ---------------------------------------------------------------------------------

const taKey = (c: Connection) => ({ authorization: `Token ${c.apiKey.trim()}` })
const tubearchivist: Adapter = {
  async test(c) {
    const p = await getObj(c, "/api/ping/", { headers: taKey(c) }, "Tube Archivist")
    return `Tube Archivist ${str(p.version, 30)}`.trim()
  },
  views: {
    async stats(c): Promise<ServiceData> {
      const [v, ch, dl] = await Promise.all([
        getObj(c, "/api/stats/video/", { headers: taKey(c) }, "Tube Archivist"),
        getObj(c, "/api/stats/channel/", { headers: taKey(c) }, "Tube Archivist").catch(() => ({}) as Record<string, unknown>),
        getObj(c, "/api/stats/download/", { headers: taKey(c) }, "Tube Archivist").catch(() => ({}) as Record<string, unknown>),
      ])
      return {
        stats: [
          { label: "Videos", value: num(v.doc_count).toLocaleString("en-US") },
          ...(num(v.media_size) ? [{ label: "Size", value: formatBytes(num(v.media_size)) }] : []),
          ...(num(v.duration) ? [{ label: "Duration", value: formatDuration(num(v.duration)) }] : []),
          ...(ch.doc_count !== undefined ? [{ label: "Channels", value: String(num(ch.doc_count)) }] : []),
          ...(dl.pending !== undefined ? [{ label: "Pending downloads", value: String(num(dl.pending)) }] : []),
        ],
      }
    },
  },
}

// --- Audiobookshelf ---------------------------------------------------------------------------------

const audiobookshelf: Adapter = {
  async test(c) {
    const me = await getObj(c, "/api/me", { headers: bearer(c) }, "Audiobookshelf")
    return `Audiobookshelf (${str(me.username, 60)})`
  },
  views: {
    async libraries(c): Promise<ServiceData> {
      const libs = arr((await getObj(c, "/api/libraries", { headers: bearer(c) }, "Audiobookshelf")).libraries).slice(0, 12)
      const stats = await Promise.all(
        libs.map(async (l) => {
          const id = str(l.id, 64)
          const s = /^[\w-]{1,64}$/.test(id) ? await getObj(c, `/api/libraries/${id}/stats`, { headers: bearer(c) }, "Audiobookshelf").catch(() => ({}) as Record<string, unknown>) : {}
          return { label: str(l.name, 40), value: `${num(s.totalItems)} · ${formatDuration(num(s.totalDuration))}` }
        }),
      )
      const ls = await getObj(c, "/api/me/listening-stats", { headers: bearer(c) }, "Audiobookshelf").catch(() => ({}) as Record<string, unknown>)
      return { stats: [...stats, ...(ls.totalTime !== undefined ? [{ label: "You listened", value: formatDuration(num(ls.totalTime)) }] : [])], empty: stats.length ? undefined : "No libraries." }
    },
    async progress(c, o) {
      const list = arr((await getObj(c, "/api/me/items-in-progress", { headers: bearer(c) }, "Audiobookshelf")).libraryItems)
      const items: Item[] = list.map((x) => {
        const m = obj(obj(x.media).metadata)
        return { id: str(x.id, 64), title: str(m.title, 160) || "(untitled)", subtitle: str(m.authorName, 120) || undefined, tone: "busy", state: x.mediaType === "podcast" ? "Podcast" : "Book" }
      })
      return listData(items, o, [], "Nothing in progress.")
    },
  },
}

// --- Komga ------------------------------------------------------------------------------------------

const komgaKey = header("x-api-key")
const komga: Adapter = {
  async test(c) {
    const me = await getObj(c, "/api/v2/users/me", { headers: komgaKey(c) }, "Komga")
    return `Komga (${str(me.email, 80)})`
  },
  views: {
    async stats(c): Promise<ServiceData> {
      const [libs, series, books] = await Promise.all([
        getAny(c, "/api/v1/libraries", { headers: komgaKey(c) }, "Komga"),
        getObj(c, "/api/v1/series", { headers: komgaKey(c), query: { size: 1 } }, "Komga"),
        getObj(c, "/api/v1/books", { headers: komgaKey(c), query: { size: 1 } }, "Komga"),
      ])
      return {
        stats: [
          { label: "Libraries", value: String(arr(libs).length) },
          { label: "Series", value: num(series.totalElements).toLocaleString("en-US") },
          { label: "Books", value: num(books.totalElements).toLocaleString("en-US") },
        ],
      }
    },
    async latest(c, o) {
      const p = await getObj(c, "/api/v1/books/latest", { headers: komgaKey(c), query: { size: Math.min(50, o.limit) } }, "Komga")
      const items: Item[] = arr(p.content).map((b) => ({ id: str(b.id, 40), title: str(obj(b.metadata).title, 160) || str(b.name, 160), subtitle: str(b.seriesTitle, 120) || undefined, tone: "idle", state: "New", when: iso(b.created) }))
      return listData(items, o, [], "No books yet.")
    },
  },
}

// --- Stash (GraphQL) --------------------------------------------------------------------------------

const stash: Adapter = {
  async test(c) {
    await stashStats(c)
    return "Stash"
  },
  views: {
    async stats(c): Promise<ServiceData> {
      const s = await stashStats(c)
      return {
        stats: [
          { label: "Scenes", value: num(s.scene_count).toLocaleString("en-US") },
          { label: "Images", value: num(s.image_count).toLocaleString("en-US") },
          { label: "Galleries", value: num(s.gallery_count).toLocaleString("en-US") },
          { label: "Performers", value: num(s.performer_count).toLocaleString("en-US") },
          { label: "Size", value: formatBytes(num(s.scenes_size)) },
          { label: "Duration", value: formatDuration(num(s.scenes_duration)) },
        ],
      }
    },
  },
}
async function stashStats(c: Connection) {
  const r = await request(c, "/graphql", { headers: c.apiKey.trim() ? { apikey: c.apiKey.trim() } : {}, json: { query: "{ stats { scene_count image_count gallery_count performer_count scenes_size scenes_duration } }" } })
  if (r.status === 401 || r.status === 403) throw new ServiceError("Stash refused the API key.", r.status)
  const s = obj(obj(obj(expectOk(r, "Stash").json()).data).stats)
  if (s.scene_count === undefined) throw new ServiceError("That doesn't look like Stash.")
  return s
}

// --- RomM -------------------------------------------------------------------------------------------

const romm: Adapter = {
  async test(c) {
    await getObj(c, "/api/stats", { headers: { authorization: basicAuth(c.username, c.password) } }, "RomM")
    return "RomM"
  },
  views: {
    async stats(c): Promise<ServiceData> {
      const s = await getObj(c, "/api/stats", { headers: { authorization: basicAuth(c.username, c.password) } }, "RomM")
      return {
        stats: [
          { label: "Platforms", value: String(num(s.PLATFORMS)) },
          { label: "Games", value: num(s.ROMS).toLocaleString("en-US") },
          { label: "Saves", value: String(num(s.SAVES)) },
          { label: "States", value: String(num(s.STATES)) },
          { label: "Size", value: formatBytes(num(s.TOTAL_FILESIZE_BYTES ?? s.FILESIZE)) },
        ],
      }
    },
  },
}

// --- xTeVe ------------------------------------------------------------------------------------------

const xteveTokens = sessionStore<string>()
async function xteve(c: Connection, cmd: Record<string, unknown>): Promise<Record<string, unknown>> {
  let token = xteveTokens.get(c)
  if (!token && (c.username || c.password)) {
    const login = obj(expectOk(await request(c, "/api/", { json: { cmd: "login", username: c.username, password: c.password } }), "xTeVe").json())
    if (login.status !== true) throw new ServiceError("xTeVe refused the login.", 401)
    token = str(login.token, 200)
    xteveTokens.set(c, token)
  }
  const r = obj(expectOk(await request(c, "/api/", { json: { ...cmd, ...(token ? { token } : {}) } }), "xTeVe").json())
  if (r.status !== true) {
    xteveTokens.drop(c)
    throw new ServiceError(`xTeVe: ${str(r.err, 120) || "request refused"}`)
  }
  if (typeof r.token === "string") xteveTokens.set(c, r.token)
  return r
}
const xtevesvc: Adapter = {
  async test(c) {
    xteveTokens.drop(c)
    return `xTeVe ${str((await xteve(c, { cmd: "status" }))["version.xteve"], 20)}`.trim()
  },
  views: {
    async status(c): Promise<ServiceData> {
      const s = await xteve(c, { cmd: "status" })
      return {
        stats: [
          { label: "Streams active", value: String(num(s["streams.active"])) },
          { label: "Channels", value: String(num(s["streams.all"])) },
          { label: "Mapped (XEPG)", value: String(num(s["streams.xepg"])) },
        ],
      }
    },
  },
  forget: (c) => xteveTokens.drop(c),
}

export const TAIL_MEDIA_ADAPTERS = { aria2, slskd, bazarr, autobrr, tdarr, unmanic, fileflows, maintainerr, tubearchivist, audiobookshelf, komga, stash, romm, xteve: xtevesvc }
