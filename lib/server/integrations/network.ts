import type { ActionRef, ServiceData } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { ServiceError, basicAuth, expectOk, getJson, num, obj, request, str } from "@/lib/server/integrations/http"
import { loginGuard, sessionStore, singleFlight, type Adapter } from "@/lib/server/integrations/types"

const PAUSE_5: ActionRef = { id: "pause-5m", label: "Pause 5 min", icon: "shield-off" }
const PAUSE_30: ActionRef = { id: "pause-30m", label: "Pause 30 min", icon: "shield-off" }
const ENABLE: ActionRef = { id: "enable", label: "Turn blocking on", icon: "shield" }
const GRAVITY: ActionRef = { id: "gravity", label: "Update the lists", icon: "download", confirm: "Update now?" }
const RESTART_DNS: ActionRef = { id: "restart-dns", label: "Restart DNS", icon: "rotate", confirm: "Restart DNS?" }
const REFRESH_FILTERS: ActionRef = { id: "refresh-filters", label: "Update the filters", icon: "download" }

const mins = (s: number) => (s >= 60 ? `${Math.ceil(s / 60)} min` : `${Math.max(1, Math.round(s))} s`)
const count = (n: number) => Math.round(n).toLocaleString("en-US")

// --- Pi-hole 6 ----------------------------------------------------------------------------------

type PhSession = { sid: string | null; until: number; validity: number }
const phSessions = sessionStore<PhSession>()
const phGuard = loginGuard()
const phOnce = singleFlight<PhSession>()
const phLogin = (c: Connection) => phOnce(c, () => phLoginNow(c))

async function phLoginNow(c: Connection): Promise<PhSession> {
  phGuard.check(c)
  const r = await request(c, "/api/auth", { json: { password: c.password } })
  if (r.status === 404) throw new ServiceError("No Pi-hole 6 API at this address (Pi-hole 5 isn't supported).", 404)
  if (r.status === 401) {
    phGuard.fail(c, "Pi-hole refused the password. Use an app password if two-factor login is on.")
    throw new ServiceError("Pi-hole refused the password.", 401)
  }
  if (r.status === 429) throw new ServiceError("Pi-hole has no free API session. Lower the sessions in use or wait until old ones expire.", 429)
  expectOk(r, "Pi-hole")
  const s = obj(obj(r.json()).session)
  if (s.valid !== true) {
    phGuard.fail(c, "Pi-hole refused the password.")
    throw new ServiceError("Pi-hole refused the password.", 401)
  }
  phGuard.ok(c)
  const sid = typeof s.sid === "string" && s.sid ? s.sid : null
  const validity = Math.max(60, num(s.validity, 1800))
  const session = { sid, validity, until: Date.now() + (validity - 30) * 1000 }
  phSessions.set(c, session)
  return session
}

async function ph(c: Connection, path: string, json?: unknown, retry = true): Promise<Record<string, unknown>> {
  let s = phSessions.get(c)
  if (!s || s.until < Date.now()) s = await phLogin(c)
  const r = await request(c, path, { json, headers: s.sid ? { "x-ftl-sid": s.sid } : {} })
  if (r.status === 401 && retry) {
    phSessions.drop(c)
    return ph(c, path, json, false)
  }
  expectOk(r, "Pi-hole")
  // Every answer extends the session by its validity.
  s.until = Date.now() + (s.validity - 30) * 1000
  return obj(r.json())
}

const phBlocking = (blocking: boolean, timer: number | null) => ({
  views: ["blocking"],
  target: false,
  run: async (c: Connection) => {
    await ph(c, "/api/dns/blocking", { blocking, timer })
    return blocking ? "Blocking is on." : `Blocking paused for ${mins(timer ?? 0)}.`
  },
})

/** Actions answer with text (gravity streams its log), not JSON. */
const phAction = (path: string, message: string, timeoutMs: number) => ({
  views: ["blocking"],
  target: false,
  run: async (c: Connection) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      let s = phSessions.get(c)
      if (!s || s.until < Date.now()) s = await phLogin(c)
      const r = await request(c, path, { method: "POST", headers: s.sid ? { "x-ftl-sid": s.sid } : {}, timeoutMs })
      if (r.status === 401 && attempt === 0) {
        phSessions.drop(c)
        continue
      }
      if (r.status === 403)
        throw new ServiceError("Pi-hole refused: an app password may only do this with “Permit destructive actions via API” (webserver.api.app_sudo) on.", 403)
      expectOk(r, "Pi-hole")
      s.until = Date.now() + (s.validity - 30) * 1000
      return message
    }
    throw new ServiceError("Pi-hole refused the login.")
  },
})

const pihole: Adapter = {
  async test(c) {
    phSessions.drop(c)
    phGuard.ok(c)
    await phLogin(c)
    const v = obj(await ph(c, "/api/info/version"))
    const core = obj(obj(obj(v.version).core).local)
    return `Pi-hole ${str(core.version, 40) || "6"}`
  },
  views: {
    async blocking(c): Promise<ServiceData> {
      const [summary, blocking] = await Promise.all([ph(c, "/api/stats/summary"), ph(c, "/api/dns/blocking")])
      const q = obj(summary.queries)
      const on = blocking.blocking === "enabled"
      const timer = num(blocking.timer)
      return {
        stats: [
          { label: "Blocking", value: on ? "On" : timer > 0 ? `Off, ${mins(timer)} left` : "Off", tone: on ? "ok" : "warn" },
          { label: "Queries today", value: count(num(q.total)) },
          { label: "Blocked", value: `${count(num(q.blocked))} (${num(q.percent_blocked).toFixed(1)} %)` },
          { label: "On the lists", value: count(num(obj(summary.gravity).domains_being_blocked)) },
          { label: "Clients", value: count(num(obj(summary.clients).active)) },
        ],
        actions: [...(on ? [PAUSE_5, PAUSE_30] : [ENABLE]), GRAVITY, RESTART_DNS],
      }
    },
  },
  actions: {
    gravity: phAction("/api/action/gravity", "The block lists are up to date.", 300_000),
    "restart-dns": phAction("/api/action/restartdns", "DNS restarted.", 30_000),
    "pause-5m": phBlocking(false, 300),
    "pause-30m": phBlocking(false, 1800),
    enable: phBlocking(true, null),
  },
  async forget(c) {
    // Give the session back: Pi-hole allows only a few at a time.
    const s = phSessions.get(c)
    phSessions.drop(c)
    if (s?.sid) await request(c, "/api/auth", { method: "DELETE", headers: { "x-ftl-sid": s.sid } }).catch(() => {})
  },
}

// --- AdGuard Home ----------------------------------------------------------------------------------

const ag = (c: Connection) => ({ authorization: basicAuth(c.username, c.password) })

const agProtection = (enabled: boolean, ms: number) => ({
  views: ["blocking"],
  target: false,
  run: async (c: Connection) => {
    expectOk(await request(c, "/control/protection", { json: enabled ? { enabled: true } : { enabled: false, duration: ms }, headers: ag(c) }), "AdGuard Home")
    return enabled ? "Protection is on." : `Protection paused for ${mins(ms / 1000)}.`
  },
})

const adguard: Adapter = {
  async test(c) {
    const s = obj(await getJson(c, "/control/status", { headers: ag(c) }, "AdGuard Home"))
    if (typeof s.protection_enabled !== "boolean") throw new ServiceError("That doesn't look like AdGuard Home.")
    return `AdGuard Home ${str(s.version, 40)}`
  },
  views: {
    async blocking(c): Promise<ServiceData> {
      const [status, stats, filtering] = await Promise.all([
        getJson(c, "/control/status", { headers: ag(c) }, "AdGuard Home"),
        getJson(c, "/control/stats", { headers: ag(c) }, "AdGuard Home"),
        getJson(c, "/control/filtering/status", { headers: ag(c) }, "AdGuard Home"),
      ])
      const s = obj(status)
      const st = obj(stats)
      const on = s.protection_enabled === true
      const left = num(s.protection_disabled_duration) / 1000
      const total = num(st.num_dns_queries)
      const blocked = num(st.num_blocked_filtering) + num(st.num_replaced_safebrowsing) + num(st.num_replaced_parental)
      const rules = (Array.isArray(obj(filtering).filters) ? (obj(filtering).filters as unknown[]) : [])
        .map(obj)
        .filter((f) => f.enabled === true)
        .reduce((sum, f) => sum + num(f.rules_count), 0)
      return {
        stats: [
          { label: "Protection", value: on ? "On" : left > 0 ? `Off, ${mins(left)} left` : "Off", tone: on ? "ok" : "warn" },
          { label: "Queries", value: count(total) },
          { label: "Blocked", value: `${count(blocked)} (${total ? ((blocked / total) * 100).toFixed(1) : "0.0"} %)` },
          { label: "Rules", value: count(rules) },
          { label: "Avg. time", value: `${(num(st.avg_processing_time) * 1000).toFixed(0)} ms` },
        ],
        actions: [...(on ? [PAUSE_5, PAUSE_30] : [ENABLE]), REFRESH_FILTERS],
      }
    },
  },
  actions: {
    "refresh-filters": {
      views: ["blocking"],
      target: false,
      async run(c) {
        const r = await request(c, "/control/filtering/refresh", { json: { whitelist: false }, headers: ag(c), timeoutMs: 120_000 })
        expectOk(r, "AdGuard Home")
        const updated = num(obj((() => { try { return r.json() } catch { return {} } })()).updated)
        return updated ? `${updated} filter list${updated === 1 ? "" : "s"} updated.` : "The filter lists are up to date."
      },
    },
    "pause-5m": agProtection(false, 300_000),
    "pause-30m": agProtection(false, 1_800_000),
    enable: agProtection(true, 0),
  },
}

export const NETWORK_ADAPTERS = { pihole, adguard }
