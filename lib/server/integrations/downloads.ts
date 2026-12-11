import type { ActionRef, Item, ServiceData, Tone } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes } from "@/lib/utils"
import { ServiceError, arr, baseUrl, basicAuth, cookieFrom, expectOk, num, obj, request, str, urlFor, type RequestInit } from "@/lib/server/integrations/http"
import { DOWNLOAD_ORDER, eta, loginGuard, sessionStore, singleFlight, speed, type ActionDef, type Adapter, type ViewOptions } from "@/lib/server/integrations/types"

const PAUSE: ActionRef = { id: "pause", label: "Pause", icon: "pause" }
const RESUME: ActionRef = { id: "resume", label: "Resume", icon: "play" }
const PAUSE_ALL: ActionRef = { id: "pause-all", label: "Pause all", icon: "pause" }
const RESUME_ALL: ActionRef = { id: "resume-all", label: "Resume all", icon: "play" }
const LIMIT_INPUT = { kind: "number" as const, label: "Download limit (0 = none)", min: 0, max: 10_000, step: 0.1, unit: "MB/s" }
const limitRef = (current?: number): ActionRef => ({ id: "limit", label: "Speed limit", icon: "gauge", input: { ...LIMIT_INPUT, value: current } })
const ALT_ON: ActionRef = { id: "alt-on", label: "Turtle mode on", icon: "turtle" }
const ALT_OFF: ActionRef = { id: "alt-off", label: "Turtle mode off", icon: "turtle" }
const PAUSE_FOR: ActionRef = { id: "pause-for", label: "Pause for…", icon: "timer", input: { kind: "number", label: "Pause the queue for", min: 1, max: 1440, step: 1, unit: "min", value: 30 } }
/** A download limit in MB/s (1 MB = 1,000,000 bytes, as the clients show it). */
const LIMIT_VALUE = { kind: "number" as const, min: 0, max: 10_000 }
const mbs = (bytesPerSecond: number) => Math.round((bytesPerSecond / 1e6) * 10) / 10
const limitText = (mb: number) => (mb > 0 ? `${mb} MB/s` : "no limit")

function finish(items: Item[], o: ViewOptions, stats: ServiceData["stats"], empty = "Nothing in the queue.", extra: ActionRef[] = []): ServiceData {
  const sorted = [...items].sort((a, b) => (DOWNLOAD_ORDER[a.tone ?? "idle"] ?? 2) - (DOWNLOAD_ORDER[b.tone ?? "idle"] ?? 2))
  return {
    stats,
    items: sorted.slice(0, o.limit),
    more: Math.max(0, sorted.length - o.limit),
    empty,
    actions: [PAUSE_ALL, RESUME_ALL, ...extra],
  }
}

const meta = (...parts: (string | false | undefined | null)[]) => parts.filter((p): p is string => !!p)

// --- qBittorrent (WebUI API v2) ---------------------------------------------------------------

type QbSession = { sid: string | null; api: number[] }
const qbSessions = sessionStore<QbSession>()
const qbGuard = loginGuard()
const qbOnce = singleFlight<QbSession>()
const HASH = /^[a-fA-F0-9]{40}$|^[a-fA-F0-9]{64}$/

const qbLogin = (c: Connection) => qbOnce(c, () => qbLoginNow(c))

async function qbLoginNow(c: Connection): Promise<QbSession> {
  qbGuard.check(c)
  const origin = urlFor(c, "/").origin
  // qBittorrent checks Referer/Origin against its own host (CSRF protection).
  const hdr = { referer: origin, origin }
  let sid: string | null = null
  if (c.username || c.password) {
    const r = await request(c, "/api/v2/auth/login", { form: { username: c.username, password: c.password }, headers: hdr })
    if (r.status === 403) {
      qbGuard.fail(c, "qBittorrent has banned Specula's address after failed logins. Unban it (or wait) and check the password.")
      throw new ServiceError("qBittorrent has banned Specula's address after failed logins.", 403)
    }
    expectOk(r, "qBittorrent")
    if (r.text().trim() !== "Ok.") {
      qbGuard.fail(c, "qBittorrent refused the username or password.")
      throw new ServiceError("qBittorrent refused the username or password.", 401)
    }
    sid = cookieFrom(r.headers, "SID")
  }
  const v = await request(c, "/api/v2/app/webapiVersion", { headers: { ...hdr, ...(sid ? { cookie: `SID=${sid}` } : {}) } })
  if (v.status === 403) {
    qbGuard.fail(c, "qBittorrent needs a login for Specula's address. Enter the Web UI username and password.")
    throw new ServiceError("qBittorrent needs a login for Specula's address.", 403)
  }
  expectOk(v, "qBittorrent")
  const version = v.text().trim().replace(/^v/, "")
  if (!/^\d+(\.\d+)*$/.test(version)) throw new ServiceError("That doesn't look like qBittorrent's Web UI.")
  const api = version.split(".").map(Number)
  qbGuard.ok(c)
  const s = { sid, api }
  qbSessions.set(c, s)
  return s
}

async function qb(c: Connection, path: string, init: RequestInit = {}, retry = true): Promise<{ s: QbSession; r: Awaited<ReturnType<typeof request>> }> {
  const s = qbSessions.get(c) ?? (await qbLogin(c))
  const origin = urlFor(c, "/").origin
  const r = await request(c, path, { ...init, headers: { referer: origin, origin, ...(s.sid ? { cookie: `SID=${s.sid}` } : {}), ...(init.headers ?? {}) } })
  if ((r.status === 403 || r.status === 401) && retry) {
    qbSessions.drop(c)
    return qb(c, path, init, false)
  }
  expectOk(r, "qBittorrent")
  return { s, r }
}

/** WebAPI 2.11 (qBittorrent 5) renamed pause/resume to stop/start. */
const qbNew = (s: QbSession) => s.api[0] > 2 || (s.api[0] === 2 && s.api[1] >= 11)

function qbItem(t: Record<string, unknown>): Item {
  const state = str(t.state)
  const progress = num(t.progress) * 100
  let tone: Tone = "idle"
  let label = "Queued"
  if (["downloading", "forcedDL", "metaDL", "forcedMetaDL"].includes(state)) [tone, label] = ["busy", "Downloading"]
  else if (state === "stalledDL") [tone, label] = ["warn", "Stalled"]
  else if (["uploading", "forcedUP"].includes(state)) [tone, label] = ["ok", "Seeding"]
  else if (state === "stalledUP" || state === "queuedUP") [tone, label] = ["ok", progress >= 100 ? "Seeding" : "Queued"]
  else if (["pausedDL", "stoppedDL"].includes(state)) [tone, label] = ["idle", "Paused"]
  else if (["pausedUP", "stoppedUP"].includes(state)) [tone, label] = ["ok", "Completed"]
  else if (state === "queuedDL") [tone, label] = ["idle", "Queued"]
  else if (state.startsWith("checking") || state === "moving" || state === "allocating") [tone, label] = ["busy", state === "moving" ? "Moving" : "Checking"]
  else if (state === "error" || state === "missingFiles") [tone, label] = ["down", state === "error" ? "Error" : "Files missing"]
  const paused = ["pausedDL", "stoppedDL", "pausedUP", "stoppedUP"].includes(state)
  const dl = num(t.dlspeed)
  const up = num(t.upspeed)
  return {
    id: str(t.hash, 64),
    title: str(t.name) || "(unnamed)",
    tone,
    state: label,
    progress: Math.round(progress * 10) / 10,
    meta: meta(formatBytes(num(t.size)), dl > 0 && `↓ ${speed(dl)}`, up > 0 && `↑ ${speed(up)}`, progress < 100 && eta(num(t.eta))),
    actions: [paused ? RESUME : PAUSE],
  }
}

const qbAction = (stop: boolean, all: boolean): ActionDef => ({
  views: ["downloads"],
  target: !all,
  targetPattern: HASH,
  run: async (c, target) => {
    const s = qbSessions.get(c) ?? (await qbLogin(c))
    const path = qbNew(s) ? (stop ? "/api/v2/torrents/stop" : "/api/v2/torrents/start") : stop ? "/api/v2/torrents/pause" : "/api/v2/torrents/resume"
    await qb(c, path, { form: { hashes: all ? "all" : target! } })
  },
})

/** Turtle mode only toggles, so the current mode is read first: two clicks can't undo each other. */
const qbTurtle = (on: boolean): ActionDef => ({
  views: ["downloads"],
  target: false,
  async run(c) {
    const { r } = await qb(c, "/api/v2/transfer/speedLimitsMode")
    if ((r.text().trim() === "1") !== on) await qb(c, "/api/v2/transfer/toggleSpeedLimitsMode", { form: {} })
    return on ? "Turtle mode is on (alternative speed limits)." : "Turtle mode is off."
  },
})

const qbittorrent: Adapter = {
  async test(c) {
    qbSessions.drop(c)
    qbGuard.ok(c)
    await qbLogin(c)
    const { r } = await qb(c, "/api/v2/app/version")
    return `qBittorrent ${r.text().trim().slice(0, 20)}`
  },
  views: {
    async downloads(c, o) {
      const [{ r: info }, { r: list }, { r: mode }] = await Promise.all([
        qb(c, "/api/v2/transfer/info"),
        qb(c, "/api/v2/torrents/info", { query: { sort: "added_on", reverse: "true", limit: 300 } }),
        qb(c, "/api/v2/transfer/speedLimitsMode"),
      ])
      const t = obj(info.json())
      const items = arr(list.json()).map(qbItem)
      const turtle = mode.text().trim() === "1"
      const limit = mbs(num(t.dl_rate_limit))
      return finish(
        items,
        o,
        [
          { label: "Down", value: speed(num(t.dl_info_speed)) },
          { label: "Up", value: speed(num(t.up_info_speed)) },
          { label: "Active", value: String(items.filter((i) => i.tone === "busy").length) },
          ...(turtle ? [{ label: "Turtle mode", value: "On", tone: "warn" as Tone }] : limit > 0 ? [{ label: "Limit", value: limitText(limit) }] : []),
        ],
        undefined,
        [turtle ? ALT_OFF : ALT_ON, limitRef(limit)],
      )
    },
  },
  actions: {
    pause: qbAction(true, false),
    resume: qbAction(false, false),
    "pause-all": qbAction(true, true),
    "resume-all": qbAction(false, true),
    "alt-on": qbTurtle(true),
    "alt-off": qbTurtle(false),
    limit: {
      views: ["downloads"],
      target: false,
      value: LIMIT_VALUE,
      async run(c, _t, _o, v) {
        await qb(c, "/api/v2/transfer/setDownloadLimit", { form: { limit: String(Math.round(Number(v) * 1e6)) } })
        return `Download limit: ${limitText(Number(v))}.`
      },
    },
  },
  forget: (c) => qbSessions.drop(c),
}

// --- Transmission (RPC) ------------------------------------------------------------------------

const trSessions = sessionStore<string>()
/** The web interface's address, or the RPC address itself (…/transmission/rpc). */
const rpcPath = (c: Connection) => (/\/rpc$/.test(baseUrl(c).pathname) ? "" : "/transmission/rpc")

async function tr(c: Connection, method: string, args: Record<string, unknown> = {}, retry = true): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {}
  const sid = trSessions.get(c)
  if (sid) headers["x-transmission-session-id"] = sid
  if (c.username || c.password) headers.authorization = basicAuth(c.username, c.password)
  const r = await request(c, rpcPath(c), { json: { method, arguments: args }, headers })
  if (r.status === 409 && retry) {
    const next = r.headers.get("x-transmission-session-id")
    if (!next || !/^[\w+/=-]{1,128}$/.test(next)) throw new ServiceError("That doesn't look like Transmission's RPC.")
    trSessions.set(c, next)
    return tr(c, method, args, false)
  }
  expectOk(r, "Transmission")
  const body = obj(r.json())
  if (body.result !== "success") throw new ServiceError(`Transmission: ${str(body.result, 120) || "request failed"}`)
  return obj(body.arguments)
}

const TR_STATUS: Record<number, [Tone, string]> = {
  0: ["idle", "Paused"],
  1: ["busy", "Waiting to check"],
  2: ["busy", "Checking"],
  3: ["idle", "Queued"],
  4: ["busy", "Downloading"],
  5: ["ok", "Queued to seed"],
  6: ["ok", "Seeding"],
}

const trAction = (method: "torrent-stop" | "torrent-start", all: boolean): ActionDef => ({
  views: ["downloads"],
  target: !all,
  targetPattern: HASH,
  run: async (c, target) => void (await tr(c, method, all ? {} : { ids: [target] })),
})

const trSpeedBytes = (session: Record<string, unknown>) => {
  const b = num(obj(session.units)["speed-bytes"])
  return b === 1024 ? 1024 : 1000
}

const transmission: Adapter = {
  async test(c) {
    trSessions.drop(c)
    const s = await tr(c, "session-get", { fields: ["version"] })
    return `Transmission ${str(s.version, 40)}`.trim()
  },
  views: {
    async downloads(c, o) {
      const [stats, list, session] = await Promise.all([
        tr(c, "session-stats"),
        tr(c, "torrent-get", {
          fields: ["hashString", "name", "status", "percentDone", "rateDownload", "rateUpload", "eta", "totalSize", "error", "errorString", "isFinished"],
        }),
        tr(c, "session-get", { fields: ["alt-speed-enabled", "speed-limit-down", "speed-limit-down-enabled", "units"] }),
      ])
      const turtle = session["alt-speed-enabled"] === true
      const limit = session["speed-limit-down-enabled"] === true ? mbs(num(session["speed-limit-down"]) * trSpeedBytes(session)) : 0
      const items: Item[] = arr(list.torrents).map((t) => {
        let [tone, label] = TR_STATUS[num(t.status)] ?? (["idle", "Unknown"] as [Tone, string])
        const done = num(t.percentDone) * 100
        if (num(t.status) === 0 && done >= 100) [tone, label] = ["ok", "Completed"]
        if (num(t.error) > 0) [tone, label] = ["down", "Error"]
        return {
          id: str(t.hashString, 64),
          title: str(t.name) || "(unnamed)",
          tone,
          state: label,
          progress: Math.round(done * 10) / 10,
          meta: meta(formatBytes(num(t.totalSize)), num(t.rateDownload) > 0 && `↓ ${speed(num(t.rateDownload))}`, num(t.rateUpload) > 0 && `↑ ${speed(num(t.rateUpload))}`, done < 100 && eta(num(t.eta))),
          actions: [num(t.status) === 0 ? RESUME : PAUSE],
        }
      })
      return finish(
        items,
        o,
        [
          { label: "Down", value: speed(num(stats.downloadSpeed)) },
          { label: "Up", value: speed(num(stats.uploadSpeed)) },
          { label: "Active", value: String(num(stats.activeTorrentCount)) },
          ...(turtle ? [{ label: "Turtle mode", value: "On", tone: "warn" as Tone }] : limit > 0 ? [{ label: "Limit", value: limitText(limit) }] : []),
        ],
        undefined,
        [turtle ? ALT_OFF : ALT_ON, limitRef(limit)],
      )
    },
  },
  actions: {
    pause: trAction("torrent-stop", false),
    resume: trAction("torrent-start", false),
    "pause-all": trAction("torrent-stop", true),
    "resume-all": trAction("torrent-start", true),
    "alt-on": {
      views: ["downloads"],
      target: false,
      async run(c) {
        await tr(c, "session-set", { "alt-speed-enabled": true })
        return "Turtle mode is on (alternative speed limits)."
      },
    },
    "alt-off": {
      views: ["downloads"],
      target: false,
      async run(c) {
        await tr(c, "session-set", { "alt-speed-enabled": false })
        return "Turtle mode is off."
      },
    },
    limit: {
      views: ["downloads"],
      target: false,
      value: LIMIT_VALUE,
      async run(c, _t, _o, v) {
        const mb = Number(v)
        const session = await tr(c, "session-get", { fields: ["units"] })
        // Transmission counts in its own "K" (speed-bytes: 1000 by default).
        await tr(c, "session-set", mb > 0 ? { "speed-limit-down": Math.max(1, Math.round((mb * 1e6) / trSpeedBytes(session))), "speed-limit-down-enabled": true } : { "speed-limit-down-enabled": false })
        return `Download limit: ${limitText(mb)}.`
      },
    },
  },
  forget: (c) => trSessions.drop(c),
}

// --- Deluge (Web UI JSON-RPC) ------------------------------------------------------------------

const dgSessions = sessionStore<string>()
const dgGuard = loginGuard()
const dgOnce = singleFlight<string>()
let rpcId = 0

async function dgCall(c: Connection, cookie: string | null, method: string, params: unknown[]) {
  const r = await request(c, "/json", { json: { method, params, id: ++rpcId }, headers: cookie ? { cookie: `_session_id=${cookie}` } : {} })
  expectOk(r, "Deluge")
  const body = obj(r.json())
  return { r, body }
}

const dgLogin = (c: Connection) => dgOnce(c, () => dgLoginNow(c))

async function dgLoginNow(c: Connection): Promise<string> {
  dgGuard.check(c)
  const { r, body } = await dgCall(c, null, "auth.login", [c.password])
  if (body.result !== true) {
    dgGuard.fail(c, "Deluge refused the password.")
    throw new ServiceError("Deluge refused the password.", 401)
  }
  const cookie = cookieFrom(r.headers, "_session_id")
  if (!cookie) throw new ServiceError("That doesn't look like Deluge's web interface.")
  dgGuard.ok(c)
  // The web UI talks to a daemon; connect it to the first one if it isn't connected.
  const connected = await dgCall(c, cookie, "web.connected", [])
  if (connected.body.result !== true) {
    const hosts = arr<unknown[]>((await dgCall(c, cookie, "web.get_hosts", [])).body.result)
    const first = hosts[0]?.[0]
    if (typeof first !== "string") throw new ServiceError("Deluge's web interface has no daemon to connect to.")
    await dgCall(c, cookie, "web.connect", [first])
  }
  dgSessions.set(c, cookie)
  return cookie
}

async function dg(c: Connection, method: string, params: unknown[], retry = true): Promise<unknown> {
  const cookie = dgSessions.get(c) ?? (await dgLogin(c))
  const { body } = await dgCall(c, cookie, method, params)
  const err = obj(body.error)
  if (body.error) {
    // Code 1: not authenticated (session expired)
    if (num(err.code) === 1 && retry) {
      dgSessions.drop(c)
      return dg(c, method, params, false)
    }
    throw Object.assign(new ServiceError(`Deluge: ${str(err.message, 160) || "request failed"}`), { rpcCode: num(err.code) })
  }
  return body.result
}

const DG_STATE: Record<string, [Tone, string]> = {
  Downloading: ["busy", "Downloading"],
  Seeding: ["ok", "Seeding"],
  Paused: ["idle", "Paused"],
  Checking: ["busy", "Checking"],
  Queued: ["idle", "Queued"],
  Error: ["down", "Error"],
  Moving: ["busy", "Moving"],
  Allocating: ["busy", "Allocating"],
}

/**
 * Deluge 2 has pause_torrents(ids) (no ids = all); 1.3 has pause_torrent(ids) and
 * pause_all_torrents(). The 2.x name is tried first, the 1.3 one if the method is unknown.
 */
async function dgPauseResume(c: Connection, pause: boolean, ids: string[] | null) {
  const verb = pause ? "pause" : "resume"
  try {
    await dg(c, `core.${verb}_torrents`, ids ? [ids] : [])
  } catch (err) {
    if (!(err instanceof ServiceError)) throw err
    await dg(c, ids ? `core.${verb}_torrent` : `core.${verb}_all_torrents`, ids ? [ids] : [])
  }
}

const dgAction = (pause: boolean, all: boolean): ActionDef => ({
  views: ["downloads"],
  target: !all,
  targetPattern: HASH,
  run: (c, target) => dgPauseResume(c, pause, all ? null : [target!]),
})

const deluge: Adapter = {
  async test(c) {
    dgSessions.drop(c)
    dgGuard.ok(c)
    await dgLogin(c)
    const v = await dg(c, "daemon.get_version", []).catch(() => "")
    return `Deluge ${str(v, 40)}`.trim()
  },
  views: {
    async downloads(c, o) {
      const ui = obj(
        await dg(c, "web.update_ui", [["name", "state", "progress", "download_payload_rate", "upload_payload_rate", "eta", "total_wanted"], {}]),
      )
      const stats = obj(ui.stats)
      const items: Item[] = Object.entries(obj(ui.torrents)).map(([hash, v]) => {
        const t = obj(v)
        const s = str(t.state)
        let [tone, label] = DG_STATE[s] ?? (["idle", s || "Unknown"] as [Tone, string])
        const progress = num(t.progress)
        if (s === "Paused" && progress >= 100) [tone, label] = ["ok", "Completed"]
        return {
          id: hash.slice(0, 64),
          title: str(t.name) || "(unnamed)",
          tone,
          state: label,
          progress: Math.round(progress * 10) / 10,
          meta: meta(
            formatBytes(num(t.total_wanted)),
            num(t.download_payload_rate) > 0 && `↓ ${speed(num(t.download_payload_rate))}`,
            num(t.upload_payload_rate) > 0 && `↑ ${speed(num(t.upload_payload_rate))}`,
            progress < 100 && eta(num(t.eta)),
          ),
          actions: [s === "Paused" ? RESUME : PAUSE],
        }
      })
      const kib = num(await dg(c, "core.get_config_value", ["max_download_speed"]).catch(() => -1), -1)
      const limit = kib > 0 ? mbs(kib * 1024) : 0
      return finish(
        items,
        o,
        [
          { label: "Down", value: speed(num(stats.download_rate)) },
          { label: "Up", value: speed(num(stats.upload_rate)) },
          { label: "Active", value: String(items.filter((i) => i.tone === "busy").length) },
          ...(limit > 0 ? [{ label: "Limit", value: limitText(limit) }] : []),
        ],
        undefined,
        [limitRef(limit)],
      )
    },
  },
  actions: {
    limit: {
      views: ["downloads"],
      target: false,
      value: LIMIT_VALUE,
      async run(c, _t, _o, v) {
        const mb = Number(v)
        // Deluge counts in KiB/s; -1 means no limit.
        await dg(c, "core.set_config", [{ max_download_speed: mb > 0 ? Math.round(((mb * 1e6) / 1024) * 10) / 10 : -1 }])
        return `Download limit: ${limitText(mb)}.`
      },
    },
    pause: dgAction(true, false),
    resume: dgAction(false, false),
    "pause-all": dgAction(true, true),
    "resume-all": dgAction(false, true),
  },
  forget: (c) => dgSessions.drop(c),
}

// --- SABnzbd ------------------------------------------------------------------------------------

async function sab(c: Connection, query: Record<string, string | number>): Promise<Record<string, unknown>> {
  const r = await request(c, "/api", { query: { output: "json", apikey: c.apiKey, ...query } })
  expectOk(r, "SABnzbd")
  const body = obj(r.json())
  if (body.status === false || typeof body.error === "string") {
    const e = str(body.error, 160)
    throw new ServiceError(/api key/i.test(e) ? "SABnzbd refused the API key." : `SABnzbd: ${e || "request failed"}`, 401)
  }
  return body
}

const NZO = /^SABnzbd_nzo_[\w-]{1,64}$/

const sabnzbd: Adapter = {
  async test(c) {
    const v = await sab(c, { mode: "version" })
    // "version" needs no key: check the key on a call that does.
    await sab(c, { mode: "queue", limit: 1 })
    return `SABnzbd ${str(v.version, 40)}`
  },
  views: {
    async downloads(c, o) {
      const q = obj((await sab(c, { mode: "queue", limit: Math.min(100, o.limit * 2) })).queue)
      const globallyPaused = q.paused === true
      const items: Item[] = arr(q.slots).map((s) => {
        const st = str(s.status)
        let tone: Tone = "idle"
        if (st === "Downloading" && !globallyPaused) tone = "busy"
        else if (st === "Paused") tone = "idle"
        else if (/fail/i.test(st)) tone = "down"
        const mb = num(s.mb)
        return {
          id: str(s.nzo_id, 90),
          title: str(s.filename) || "(unnamed)",
          tone,
          state: globallyPaused && st !== "Paused" ? "Paused (all)" : st || "Queued",
          progress: num(s.percentage),
          meta: meta(formatBytes(mb * 1024 * 1024), st === "Downloading" && !globallyPaused && str(s.timeleft, 20) !== "0:00:00" && `${str(s.timeleft, 20)} left`),
          actions: [st === "Paused" ? RESUME : PAUSE],
        }
      })
      // speedlimit is a percentage of the line speed set in SABnzbd, speedlimit_abs the bytes per second.
      const pctLimit = num(q.speedlimit, 100)
      const limit = pctLimit > 0 && pctLimit < 100 ? mbs(num(q.speedlimit_abs)) : 0
      const data = finish(
        items,
        o,
        [
          { label: "Speed", value: speed(num(q.kbpersec) * 1024) },
          { label: "Left", value: str(q.sizeleft, 20) || "0 B" },
          { label: "Status", value: globallyPaused ? (str(q.pause_int, 20) && str(q.pause_int) !== "0" ? `Paused (${str(q.pause_int, 20)})` : "Paused") : str(q.status, 20) || "Idle", tone: globallyPaused ? "idle" : "ok" },
          ...(limit > 0 ? [{ label: "Limit", value: limitText(limit) }] : []),
        ],
        undefined,
        [PAUSE_FOR, limitRef(limit)],
      )
      data.more = Math.max(0, num(q.noofslots_total, items.length) - (data.items?.length ?? 0))
      return data
    },
  },
  actions: {
    pause: { views: ["downloads"], target: true, targetPattern: NZO, run: async (c, t) => void (await sab(c, { mode: "queue", name: "pause", value: t! })) },
    resume: { views: ["downloads"], target: true, targetPattern: NZO, run: async (c, t) => void (await sab(c, { mode: "queue", name: "resume", value: t! })) },
    "pause-all": { views: ["downloads"], target: false, run: async (c) => void (await sab(c, { mode: "pause" })) },
    "resume-all": { views: ["downloads"], target: false, run: async (c) => void (await sab(c, { mode: "resume" })) },
    "pause-for": {
      views: ["downloads"],
      target: false,
      value: { kind: "number", min: 1, max: 1440 },
      async run(c, _t, _o, v) {
        const min = Math.round(Number(v))
        await sab(c, { mode: "config", name: "set_pause", value: min })
        return `Paused for ${min} min.`
      },
    },
    limit: {
      views: ["downloads"],
      target: false,
      value: LIMIT_VALUE,
      async run(c, _t, _o, v) {
        const mb = Number(v)
        // "10M" is absolute; 100 (percent) means no limit.
        await sab(c, { mode: "config", name: "speedlimit", value: mb > 0 ? `${Math.round(mb * 10) / 10}M` : 100 })
        return `Download limit: ${limitText(mb)}.`
      },
    },
  },
}

// --- NZBGet (JSON-RPC) --------------------------------------------------------------------------

async function nzb(c: Connection, method: string, params: unknown[] = []): Promise<unknown> {
  const r = await request(c, "/jsonrpc", { json: { method, params }, headers: { authorization: basicAuth(c.username, c.password) } })
  expectOk(r, "NZBGet")
  const body = obj(r.json())
  if (body.error) throw new ServiceError(`NZBGet: ${str(obj(body.error).message, 160) || "request failed"}`)
  return body.result
}

const nzbAction = (command: "GroupPause" | "GroupResume"): ActionDef => ({
  views: ["downloads"],
  target: true,
  targetPattern: /^\d{1,10}$/,
  run: async (c, t) => {
    const ok = await nzb(c, "editqueue", [command, "", [Number(t)]])
    if (ok !== true) throw new ServiceError("NZBGet didn't change that download.")
  },
})

const nzbget: Adapter = {
  async test(c) {
    return `NZBGet ${str(await nzb(c, "version"), 40)}`
  },
  views: {
    async downloads(c, o) {
      const [status, groups] = await Promise.all([nzb(c, "status"), nzb(c, "listgroups", [0])])
      const s = obj(status)
      const paused = s.DownloadPaused === true
      const items: Item[] = arr(groups).map((g) => {
        const st = str(g.Status)
        const total = num(g.FileSizeMB)
        const left = num(g.RemainingSizeMB)
        let tone: Tone = "idle"
        let label = st.charAt(0) + st.slice(1).toLowerCase().replace(/_/g, " ")
        if (st === "DOWNLOADING" && !paused) tone = "busy"
        else if (st === "PAUSED") label = "Paused"
        else if (["PP_QUEUED", "LOADING_PARS", "VERIFYING_SOURCES", "REPAIRING", "VERIFYING_REPAIRED", "RENAMING", "UNPACKING", "MOVING", "EXECUTING_SCRIPT"].includes(st)) tone = "busy"
        return {
          id: String(num(g.NZBID)),
          title: str(g.NZBName) || "(unnamed)",
          tone,
          state: label,
          progress: total > 0 ? Math.round(((total - left) / total) * 1000) / 10 : 0,
          meta: meta(formatBytes(total * 1024 * 1024)),
          actions: [st === "PAUSED" ? RESUME : PAUSE],
        }
      })
      const data = finish(items, o, [
        { label: "Speed", value: speed(num(s.DownloadRate)) },
        { label: "Left", value: formatBytes(num(s.RemainingSizeMB) * 1024 * 1024) },
        { label: "Status", value: paused ? "Paused" : "Running", tone: paused ? "idle" : "ok" },
      ])
      const limit = mbs(num(s.DownloadLimit))
      if (limit > 0) data.stats!.push({ label: "Limit", value: limitText(limit) })
      // NZBGet pauses the whole queue, not "all items": the global buttons do that.
      data.actions = [paused ? RESUME_ALL : PAUSE_ALL, PAUSE_FOR, limitRef(limit)]
      return data
    },
  },
  actions: {
    pause: nzbAction("GroupPause"),
    resume: nzbAction("GroupResume"),
    "pause-all": { views: ["downloads"], target: false, run: async (c) => void (await nzb(c, "pausedownload")) },
    "resume-all": { views: ["downloads"], target: false, run: async (c) => void (await nzb(c, "resumedownload")) },
    "pause-for": {
      views: ["downloads"],
      target: false,
      value: { kind: "number", min: 1, max: 1440 },
      async run(c, _t, _o, v) {
        const min = Math.round(Number(v))
        if ((await nzb(c, "pausedownload")) !== true || (await nzb(c, "scheduleresume", [min * 60])) !== true) throw new ServiceError("NZBGet didn't pause.")
        return `Paused for ${min} min.`
      },
    },
    limit: {
      views: ["downloads"],
      target: false,
      value: LIMIT_VALUE,
      async run(c, _t, _o, v) {
        const mb = Number(v)
        // NZBGet counts in KB/s (1024 bytes); 0 means no limit.
        if ((await nzb(c, "rate", [mb > 0 ? Math.max(1, Math.round((mb * 1e6) / 1024)) : 0])) !== true) throw new ServiceError("NZBGet didn't change the limit.")
        return `Download limit: ${limitText(mb)}.`
      },
    },
  },
}

export const DOWNLOAD_ADAPTERS = { qbittorrent, transmission, deluge, sabnzbd, nzbget }
