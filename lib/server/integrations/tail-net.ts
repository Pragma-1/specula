import type { ActionRef, Item, Meter, ServiceData, Stat, Tone } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes, formatDuration } from "@/lib/utils"
import { ServiceError, arr, basicAuth, expectOk, iso, num, obj, pct, request, str } from "@/lib/server/integrations/http"
import { cap, getAny, getObj, header, listData, plural } from "@/lib/server/integrations/kit"
import { loginGuard, param, sessionStore, singleFlight, type Adapter } from "@/lib/server/integrations/types"

const basic = (c: Connection) => ({ authorization: basicAuth(c.username, c.password) })
const optBasic = (c: Connection): Record<string, string> => (c.username || c.password ? basic(c) : {})

// --- OPNsense ---------------------------------------------------------------------------------------

function gatewayItems(list: Record<string, unknown>[]): Item[] {
  return list.map((g, i) => {
    const st = str(g.status_translated ?? g.status, 40)
    const s = str(g.status, 20).toLowerCase()
    const tone: Tone = /down|offline/i.test(st) || s === "down" ? "down" : /loss|delay|warn/i.test(st) || s === "loss" || s === "delay" ? "warn" : "ok"
    return { id: str(g.name, 60) || String(i), title: str(g.name, 60), subtitle: str(g.address ?? g.gateway ?? g.srcip, 60) || undefined, tone, state: cap(st) || "Unknown", meta: [str(g.delay, 20) ? `delay ${str(g.delay, 20)}` : "", str(g.loss, 20) ? `loss ${str(g.loss, 20)}` : ""].filter(Boolean) }
  })
}

const opnsense: Adapter = {
  async test(c) {
    const f = await getObj(c, "/api/core/firmware/status", { headers: basic(c) }, "OPNsense")
    return `OPNsense ${str(f.product_version, 30) || str(obj(f.product).product_version, 30)}`.trim()
  },
  views: {
    async overview(c): Promise<ServiceData> {
      const [gw, res, fw] = await Promise.all([
        getObj(c, "/api/routes/gateway/status", { headers: basic(c) }, "OPNsense"),
        getObj(c, "/api/diagnostics/system/system_resources", { headers: basic(c) }, "OPNsense").catch(() => ({}) as Record<string, unknown>),
        getObj(c, "/api/core/firmware/status", { headers: basic(c) }, "OPNsense").catch(() => ({}) as Record<string, unknown>),
      ])
      const rank = { down: 0, warn: 1, busy: 2, idle: 3, ok: 4 } as const
      const items = gatewayItems(arr(gw.items)).sort((a, b) => rank[a.tone ?? "idle"] - rank[b.tone ?? "idle"])
      const mem = obj(res.memory)
      const meters: Meter[] = num(mem.total) > 0 ? [{ label: "Memory", percent: pct(num(mem.used), num(mem.total)), detail: `${formatBytes(num(mem.used))} of ${formatBytes(num(mem.total))}` }] : []
      const updates = fw.upgrade_needs_reboot !== undefined || num(fw.updates) > 0
      const down = items.filter((i) => i.tone === "down").length
      return {
        stats: [
          { label: "Gateways", value: down ? `${down} down` : `${items.length} online`, tone: down ? "down" : "ok" },
          ...(str(fw.product_version) ? [{ label: "Version", value: str(fw.product_version, 30) }] : []),
          ...(updates ? [{ label: "Updates", value: num(fw.updates) ? String(num(fw.updates)) : "Available", tone: "warn" as Tone }] : []),
        ],
        meters,
        items,
        empty: "No gateways.",
      }
    },
  },
}

// --- pfSense (REST API package v2) --------------------------------------------------------------------

const pfKey = header("x-api-key")
const pfsense: Adapter = {
  async test(c) {
    const s = obj((await getObj(c, "/api/v2/status/system", { headers: pfKey(c) }, "pfSense")).data)
    return `pfSense${str(s.platform) ? ` (${str(s.platform, 40)})` : ""}`
  },
  views: {
    async overview(c): Promise<ServiceData> {
      const [sys, gw] = await Promise.all([getObj(c, "/api/v2/status/system", { headers: pfKey(c) }, "pfSense"), getObj(c, "/api/v2/status/gateways", { headers: pfKey(c) }, "pfSense").catch(() => ({ data: [] }))])
      const s = obj(sys.data)
      const rank = { down: 0, warn: 1, busy: 2, idle: 3, ok: 4 } as const
      const items = gatewayItems(arr(gw.data)).sort((a, b) => rank[a.tone ?? "idle"] - rank[b.tone ?? "idle"])
      const meters: Meter[] = [
        { label: "CPU", percent: num(s.cpu_usage) },
        { label: "Memory", percent: num(s.mem_usage) },
        { label: "Disk", percent: num(s.disk_usage) },
        ...(num(s.swap_usage) ? [{ label: "Swap", percent: num(s.swap_usage) }] : []),
      ]
      const down = items.filter((i) => i.tone === "down").length
      return {
        stats: [
          { label: "Gateways", value: down ? `${down} down` : `${items.length} online`, tone: down ? "down" : "ok" },
          ...(num(s.temp_c) ? [{ label: "Temperature", value: `${num(s.temp_c).toFixed(0)} °C` }] : []),
          ...(str(s.uptime) ? [{ label: "Up", value: str(s.uptime, 40) }] : []),
        ],
        meters,
        items,
        empty: "No gateways.",
      }
    },
  },
}

// --- Technitium DNS ------------------------------------------------------------------------------------

async function tech(c: Connection, path: string, query: Record<string, string | number> = {}) {
  const r = await request(c, path, { query: { token: c.apiKey.trim(), ...query } })
  const body = obj(expectOk(r, "Technitium").json())
  if (body.status === "invalid-token") throw new ServiceError("Technitium refused the API token.", 401)
  if (body.status !== "ok") throw new ServiceError(`Technitium: ${str(body.errorMessage, 160) || "request failed"}`)
  return obj(body.response)
}
const TECH_PAUSE: ActionRef = { id: "pause", label: "Pause blocking", icon: "shield-off", input: { kind: "number", label: "Pause for", min: 1, max: 1440, step: 1, unit: "min", value: 5 } }
const TECH_ON: ActionRef = { id: "enable", label: "Turn blocking on", icon: "shield" }
const technitium: Adapter = {
  async test(c) {
    const s = await tech(c, "/api/settings/get")
    return `Technitium DNS ${str(s.version, 30)}`.trim()
  },
  views: {
    async blocking(c): Promise<ServiceData> {
      const [settings, stats] = await Promise.all([tech(c, "/api/settings/get"), tech(c, "/api/dashboard/stats/get", { type: "LastDay", utc: "true" })])
      const s = obj(stats.stats)
      const on = settings.enableBlocking === true
      const until = iso(settings.temporaryDisableBlockingTill)
      const total = num(s.totalQueries)
      return {
        stats: [
          { label: "Blocking", value: on ? "On" : until ? "Paused" : "Off", tone: on ? "ok" : "warn" },
          { label: "Queries (24 h)", value: total.toLocaleString("en-US") },
          { label: "Blocked", value: `${num(s.totalBlocked).toLocaleString("en-US")} (${total ? ((num(s.totalBlocked) / total) * 100).toFixed(1) : "0.0"} %)` },
          { label: "Clients", value: String(num(s.totalClients)) },
          { label: "Blocked zones", value: num(s.blockedZones ?? s.blockListZones).toLocaleString("en-US") },
        ],
        actions: [on ? TECH_PAUSE : TECH_ON],
      }
    },
  },
  actions: {
    pause: {
      views: ["blocking"],
      target: false,
      value: { kind: "number", min: 1, max: 1440 },
      async run(c, _t, _o, v) {
        await tech(c, "/api/settings/temporaryDisableBlocking", { minutes: Math.round(Number(v)) })
        return `Blocking paused for ${Math.round(Number(v))} min.`
      },
    },
    enable: {
      views: ["blocking"],
      target: false,
      async run(c) {
        await tech(c, "/api/settings/set", { enableBlocking: "true" })
        return "Blocking is on."
      },
    },
  },
}

// --- Caddy (admin API) --------------------------------------------------------------------------------

const caddy: Adapter = {
  async test(c) {
    await getAny(c, "/reverse_proxy/upstreams", {}, "Caddy")
    return "Caddy admin API"
  },
  views: {
    async upstreams(c, o) {
      const list = arr(await getAny(c, "/reverse_proxy/upstreams", {}, "Caddy"))
      const items: Item[] = list.map((u, i) => ({ id: String(i), title: str(u.address, 120), tone: num(u.fails) > 0 ? "warn" : "ok", state: num(u.fails) > 0 ? plural(num(u.fails), "failure") : "OK", meta: [`${num(u.num_requests)} active requests`] }))
      return listData(items, o, [{ label: "Upstreams", value: String(items.length) }], "No reverse proxy upstreams.", true)
    },
  },
}

// --- Gluetun (control server) ---------------------------------------------------------------------------

const gluetunKey = header("x-api-key")
const GLUETUN_RESTART: ActionRef = { id: "restart", label: "Reconnect VPN", icon: "rotate", confirm: "Reconnect?" }
async function gluetunStatus(c: Connection): Promise<{ status: string; path: string }> {
  for (const path of ["/v1/vpn/status", "/v1/openvpn/status"]) {
    const r = await request(c, path, { headers: gluetunKey(c) })
    if (r.status === 404) continue
    if (r.status === 401 || r.status === 403) throw new ServiceError("Gluetun refused the API key.", r.status)
    return { status: str(obj(expectOk(r, "Gluetun").json()).status, 20), path }
  }
  throw new ServiceError("No Gluetun control server at this address (port 8000).")
}
const gluetun: Adapter = {
  async test(c) {
    const s = await gluetunStatus(c)
    return `Gluetun (VPN ${s.status || "unknown"})`
  },
  views: {
    async vpn(c): Promise<ServiceData> {
      const [s, ip] = await Promise.all([gluetunStatus(c), getObj(c, "/v1/publicip/ip", { headers: gluetunKey(c) }, "Gluetun").catch(() => ({}) as Record<string, unknown>)])
      const running = s.status === "running"
      return {
        stats: [
          { label: "VPN", value: cap(s.status) || "Unknown", tone: running ? "ok" : "down" },
          ...(str(ip.public_ip) ? [{ label: "Public IP", value: str(ip.public_ip, 45) }] : []),
          ...(str(ip.country) ? [{ label: "Location", value: [str(ip.city, 40), str(ip.country, 40)].filter(Boolean).join(", ") }] : []),
          ...(str(ip.organization) ? [{ label: "Provider", value: str(ip.organization, 60) }] : []),
        ],
        actions: [GLUETUN_RESTART],
      }
    },
  },
  actions: {
    restart: {
      views: ["vpn"],
      target: false,
      async run(c) {
        const { path } = await gluetunStatus(c)
        expectOk(await request(c, path, { method: "PUT", headers: gluetunKey(c), json: { status: "stopped" }, timeoutMs: 30_000 }), "Gluetun")
        expectOk(await request(c, path, { method: "PUT", headers: gluetunKey(c), json: { status: "running" }, timeoutMs: 30_000 }), "Gluetun")
        return "VPN reconnecting."
      },
    },
  },
}

// --- Netdata --------------------------------------------------------------------------------------------

const netdata: Adapter = {
  async test(c) {
    const i = await getObj(c, "/api/v1/info", {}, "Netdata")
    return `Netdata ${str(i.version, 30)}`
  },
  views: {
    async alarms(c, o) {
      const [info, al] = await Promise.all([getObj(c, "/api/v1/info", {}, "Netdata"), getObj(c, "/api/v1/alarms", { query: { active: "true" } }, "Netdata")])
      const a = obj(info.alarms)
      const items: Item[] = Object.values(obj(al.alarms)).map((x, i) => {
        const v = obj(x)
        const st = str(v.status, 20)
        return { id: str(v.id, 20) || String(i), title: str(v.name, 120).replace(/_/g, " "), subtitle: str(v.chart, 120) || undefined, tone: st === "CRITICAL" ? "down" : "warn", state: cap(st.toLowerCase()), meta: [str(v.value_string, 60)].filter(Boolean), when: num(v.last_status_change) ? new Date(num(v.last_status_change) * 1000).toISOString() : undefined }
      })
      return listData(items, o, [
        { label: "Critical", value: String(num(a.critical)), tone: num(a.critical) ? "down" : "ok" },
        { label: "Warning", value: String(num(a.warning)), tone: num(a.warning) ? "warn" : "ok" },
        { label: "Normal", value: String(num(a.normal)) },
      ], "No active alerts.", true)
    },
  },
}

// --- Prometheus -----------------------------------------------------------------------------------------

async function prom(c: Connection, path: string, query?: Record<string, string>) {
  const body = await getObj(c, path, { headers: optBasic(c), query }, "Prometheus")
  if (body.status !== "success") throw new ServiceError(`Prometheus: ${str(body.error, 200) || "request failed"}`)
  return body.data
}
const prometheus: Adapter = {
  async test(c) {
    const b = obj(await prom(c, "/api/v1/status/buildinfo"))
    return `Prometheus ${str(b.version, 30)}`
  },
  views: {
    async targets(c, o) {
      const d = obj(await prom(c, "/api/v1/targets", { state: "active" }))
      const items: Item[] = arr(d.activeTargets).map((t, i) => {
        const l = obj(t.labels)
        const up = t.health === "up"
        return { id: String(i), title: str(l.job, 80), subtitle: str(l.instance, 120) || undefined, tone: up ? "ok" : t.health === "down" ? "down" : "idle", state: cap(str(t.health, 20)), meta: [str(t.lastError, 160)].filter(Boolean), when: iso(t.lastScrape) }
      })
      const down = items.filter((i) => i.tone === "down").length
      return listData(items, o, [{ label: "Up", value: `${items.length - down} / ${items.length}`, tone: down ? "down" : "ok" }], "No targets.", true)
    },
    async alerts(c, o) {
      const d = obj(await prom(c, "/api/v1/alerts"))
      const items: Item[] = arr(d.alerts).map((a, i) => {
        const l = obj(a.labels)
        const firing = a.state === "firing"
        return { id: String(i), title: str(l.alertname, 120), subtitle: [str(l.instance, 80), str(l.job, 60)].filter(Boolean).join(" · ") || undefined, tone: firing ? (str(l.severity) === "critical" ? "down" : "warn") : "idle", state: cap(str(a.state, 20)), meta: [str(obj(a.annotations).summary, 160)].filter(Boolean), when: iso(a.activeAt) }
      })
      return listData(items, o, [{ label: "Firing", value: String(items.filter((i) => i.state === "Firing").length) }], "No alerts.", true)
    },
    async query(c, o) {
      const d = obj(await prom(c, "/api/v1/query", { query: param(o, "query") }))
      const result = d.resultType === "vector" ? arr(d.result) : d.resultType === "scalar" ? [{ metric: {}, value: d.result }] : []
      const items: Item[] = result.slice(0, 50).map((r, i) => {
        const m = obj(r.metric)
        const v = Number(arr<unknown>(r.value)[1])
        const labels = Object.entries(m).filter(([k]) => k !== "__name__").map(([k, x]) => `${k}=${str(x, 60)}`)
        return { id: String(i), title: str(m.__name__, 80) || labels[0] || "value", subtitle: labels.join(", ").slice(0, 200) || undefined, state: Number.isFinite(v) ? (Math.abs(v) >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : String(Number(v.toFixed(3)))) : "–" }
      })
      return listData(items, o, [], "The query returned nothing.")
    },
  },
}

// --- Scrutiny ---------------------------------------------------------------------------------------------

const scrutiny: Adapter = {
  async test(c) {
    const s = await getObj(c, "/api/summary", {}, "Scrutiny")
    if (s.success !== true) throw new ServiceError("That doesn't look like Scrutiny.")
    return "Scrutiny"
  },
  views: {
    async disks(c, o) {
      const s = obj(obj((await getObj(c, "/api/summary", {}, "Scrutiny")).data).summary)
      const items: Item[] = Object.entries(s).map(([wwn, v]) => {
        const d = obj(obj(v).device)
        const smart = obj(obj(v).smart)
        // device_status: 0 passed; bit 1 SMART failed, bit 2 Scrutiny thresholds failed.
        const status = num(d.device_status)
        return {
          id: wwn.slice(0, 64),
          title: str(d.device_name, 40) ? `/dev/${str(d.device_name, 40)}` : wwn.slice(0, 40),
          subtitle: [str(d.model_name, 60), num(d.capacity) ? formatBytes(num(d.capacity)) : ""].filter(Boolean).join(" · ") || undefined,
          tone: status === 0 ? "ok" : "down",
          state: status === 0 ? "Passed" : "Failed",
          meta: [num(smart.temp) ? `${num(smart.temp)} °C` : "", num(smart.power_on_hours) ? `${Math.round(num(smart.power_on_hours) / 24)} days on` : ""].filter(Boolean),
        } satisfies Item
      })
      const bad = items.filter((i) => i.tone === "down").length
      return listData(items, o, [{ label: "Disks", value: String(items.length) }, { label: "Failed", value: String(bad), tone: bad ? "down" : "ok" }], "No disks.", true)
    },
  },
}

// --- Healthchecks -----------------------------------------------------------------------------------------

const hcKey = header("x-api-key")
const HC_TONE: Record<string, Tone> = { up: "ok", down: "down", grace: "warn", paused: "idle", new: "idle", started: "busy" }
const HC_UUID = /^[0-9a-f-]{36}$/
const healthchecks: Adapter = {
  async test(c) {
    const r = await getObj(c, "/api/v3/checks/", { headers: hcKey(c) }, "Healthchecks")
    return `Healthchecks, ${plural(arr(r.checks).length, "check")}`
  },
  views: {
    async checks(c, o) {
      const list = arr((await getObj(c, "/api/v3/checks/", { headers: hcKey(c) }, "Healthchecks")).checks)
      const items: Item[] = list.map((x, i) => {
        const st = str(x.status, 20)
        const id = str(x.uuid, 36)
        return { id: HC_UUID.test(id) ? id : String(i), title: str(x.name, 120) || str(x.slug, 120) || "Check", subtitle: str(x.desc, 120) || undefined, tone: HC_TONE[st] ?? "idle", state: cap(st), when: iso(x.last_ping), actions: HC_UUID.test(id) ? [st === "paused" ? { id: "resume", label: "Resume", icon: "play" } : { id: "pause", label: "Pause", icon: "pause", confirm: "Pause it?" }] : undefined } satisfies Item
      })
      const down = items.filter((i) => i.tone === "down").length
      return listData(items, o, [{ label: "Up", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}` }, { label: "Down", value: String(down), tone: down ? "down" : "ok" }], "No checks.", true)
    },
  },
  actions: Object.fromEntries(
    (["pause", "resume"] as const).map((a) => [
      a,
      {
        views: ["checks"],
        target: true,
        targetPattern: HC_UUID,
        async run(c: Connection, t: string | undefined) {
          const r = await request(c, `/api/v3/checks/${t}/${a}`, { method: "POST", headers: hcKey(c), json: {} })
          if (r.status === 401 || r.status === 403) throw new ServiceError("Healthchecks refused: this needs the read-write API key.", r.status)
          expectOk(r, "Healthchecks")
          return a === "pause" ? "Paused." : "Resumed."
        },
      },
    ]),
  ),
}

// --- Gatus ------------------------------------------------------------------------------------------------

const gatus: Adapter = {
  async test(c) {
    const list = arr(await getAny(c, "/api/v1/endpoints/statuses", {}, "Gatus"))
    return `Gatus, ${plural(list.length, "endpoint")}`
  },
  views: {
    async endpoints(c, o) {
      const list = arr(await getAny(c, "/api/v1/endpoints/statuses", { query: { page: 1, pageSize: 10 } }, "Gatus"))
      const items: Item[] = list.map((e, i) => {
        const res = arr(e.results)
        const last = res[res.length - 1]
        const okCount = res.filter((r) => r.success === true).length
        const ok = last?.success === true
        return { id: str(e.key, 120) || String(i), title: str(e.name, 120), subtitle: str(e.group, 80) || undefined, tone: !last ? "idle" : ok ? "ok" : "down", state: !last ? "No data" : ok ? "Up" : "Down", meta: [last ? `${Math.round(num(last.duration) / 1e6)} ms` : "", res.length ? `${((okCount / res.length) * 100).toFixed(0)} % of the last ${res.length}` : ""].filter(Boolean), when: iso(last?.timestamp) }
      })
      const down = items.filter((i) => i.tone === "down").length
      return listData(items, o, [{ label: "Up", value: `${items.length - down} / ${items.length}`, tone: down ? "down" : "ok" }], "No endpoints.", true)
    },
  },
}

// --- Wazuh ------------------------------------------------------------------------------------------------

const wazuhTokens = sessionStore<{ token: string; until: number }>()
const wazuhGuard = loginGuard()
const wazuhOnce = singleFlight<{ token: string; until: number }>()
async function wazuhToken(c: Connection) {
  const t = wazuhTokens.get(c)
  if (t && t.until > Date.now()) return t.token
  return (
    await wazuhOnce(c, async () => {
      wazuhGuard.check(c)
      const r = await request(c, "/security/user/authenticate", { method: "POST", headers: basic(c) })
      if (r.status === 401) {
        wazuhGuard.fail(c, "Wazuh refused the username or password.")
        throw new ServiceError("Wazuh refused the username or password.", 401)
      }
      const token = str(obj(obj(expectOk(r, "Wazuh").json()).data).token, 4000)
      if (!token) throw new ServiceError("Wazuh sent no token.")
      wazuhGuard.ok(c)
      const v = { token, until: Date.now() + 10 * 60_000 }
      wazuhTokens.set(c, v)
      return v
    })
  ).token
}
const wazuh: Adapter = {
  async test(c) {
    wazuhTokens.drop(c)
    const info = obj((await getObj(c, "/", { headers: { authorization: `Bearer ${await wazuhToken(c)}` } }, "Wazuh")).data)
    return `Wazuh ${str(info.api_version, 30)}`.trim()
  },
  views: {
    async agents(c, o) {
      const h = { authorization: `Bearer ${await wazuhToken(c)}` }
      const [sum, list] = await Promise.all([
        getObj(c, "/agents/summary/status", { headers: h }, "Wazuh"),
        getObj(c, "/agents", { headers: h, query: { status: "disconnected,never_connected,pending", limit: 50, select: "name,ip,status,lastKeepAlive" } }, "Wazuh"),
      ])
      const conn = obj(obj(sum.data).connection)
      const items: Item[] = arr(obj(list.data).affected_items).map((a) => ({ id: str(a.id, 10), title: str(a.name, 80), subtitle: str(a.ip, 45) || undefined, tone: a.status === "pending" ? "busy" : "down", state: cap(str(a.status, 30).replace(/_/g, " ")), when: iso(a.lastKeepAlive) }))
      return listData(items, o, [
        { label: "Active", value: `${num(conn.active)} / ${num(conn.total)}`, tone: num(conn.disconnected) ? "warn" : "ok" },
        { label: "Disconnected", value: String(num(conn.disconnected)), tone: num(conn.disconnected) ? "down" : "ok" },
        { label: "Never connected", value: String(num(conn.never_connected)) },
      ], "All agents are connected.")
    },
  },
  forget: (c) => wazuhTokens.drop(c),
}

// --- Umami ------------------------------------------------------------------------------------------------

const umamiTokens = sessionStore<string>()
const umamiGuard = loginGuard()
const umamiOnce = singleFlight<string>()
async function umamiGet(c: Connection, path: string, query?: Record<string, string | number>, retry = true): Promise<unknown> {
  let token = umamiTokens.get(c)
  if (!token)
    token = await umamiOnce(c, async () => {
      umamiGuard.check(c)
      const r = await request(c, "/api/auth/login", { json: { username: c.username, password: c.password } })
      if (r.status === 401 || r.status === 400) {
        umamiGuard.fail(c, "Umami refused the username or password.")
        throw new ServiceError("Umami refused the username or password.", 401)
      }
      const t = str(obj(expectOk(r, "Umami").json()).token, 4000)
      if (!t) throw new ServiceError("Umami sent no token.")
      umamiGuard.ok(c)
      umamiTokens.set(c, t)
      return t
    })
  const r = await request(c, path, { headers: { authorization: `Bearer ${token}` }, query })
  if (r.status === 401 && retry) {
    umamiTokens.drop(c)
    return umamiGet(c, path, query, false)
  }
  return expectOk(r, "Umami").json()
}
/** Umami 2 answered { value, prev }; newer versions plain numbers. */
const uval = (v: unknown) => (typeof v === "number" ? v : num(obj(v).value))
const umami: Adapter = {
  async test(c) {
    umamiTokens.drop(c)
    const w = obj(await umamiGet(c, "/api/websites"))
    return `Umami, ${plural(arr(w.data ?? w).length, "website")}`
  },
  views: {
    async websites(c, o) {
      const w = await umamiGet(c, "/api/websites")
      const sites = arr(Array.isArray(w) ? w : obj(w).data).filter((s) => /^[0-9a-f-]{36}$/.test(str(s.id))).slice(0, Math.min(o.limit, 20))
      const start = new Date()
      start.setUTCHours(0, 0, 0, 0)
      const items: Item[] = await Promise.all(
        sites.map(async (s) => {
          const st = obj(await umamiGet(c, `/api/websites/${str(s.id)}/stats`, { startAt: start.getTime(), endAt: Date.now() }).catch(() => ({})))
          const active = obj(await umamiGet(c, `/api/websites/${str(s.id)}/active`).catch(() => ({})))
          const now = typeof active.visitors === "number" ? active.visitors : num(active.x)
          return { id: str(s.id), title: str(s.name, 80) || str(s.domain, 80), subtitle: str(s.domain, 120) || undefined, tone: now ? "busy" : "idle", state: `${now} now`, meta: [`${uval(st.pageviews)} views`, `${uval(st.visitors)} visitors`] } satisfies Item
        }),
      )
      return listData(items, o, [{ label: "Views today", value: String(items.reduce((n, i) => n + (Number(/^\d+/.exec(i.meta?.[0] ?? "")?.[0]) || 0), 0)) }], "No websites.")
    },
  },
  forget: (c) => umamiTokens.drop(c),
}

// --- Frigate ----------------------------------------------------------------------------------------------

const frigateCookies = sessionStore<string>()
async function frigateGet(c: Connection, path: string, query?: Record<string, string | number>, retry = true): Promise<unknown> {
  let cookie = frigateCookies.get(c)
  if (!cookie && (c.username || c.password)) {
    const r = await request(c, "/api/login", { json: { user: c.username, password: c.password } })
    if (r.status === 401 || r.status === 400) throw new ServiceError("Frigate refused the username or password.", 401)
    expectOk(r, "Frigate")
    const set = r.headers.get("set-cookie") ?? ""
    const m = /frigate_token=([^;]+)/.exec(set)
    if (!m) throw new ServiceError("Frigate sent no session.")
    cookie = `frigate_token=${m[1]}`
    frigateCookies.set(c, cookie)
  }
  const r = await request(c, path, { headers: cookie ? { cookie } : {}, query })
  if (r.status === 401 && retry && cookie) {
    frigateCookies.drop(c)
    return frigateGet(c, path, query, false)
  }
  if (r.status === 401) throw new ServiceError("Frigate wants a login (port 8971): enter a Frigate user.", 401)
  return expectOk(r, "Frigate").json()
}
const frigate: Adapter = {
  async test(c) {
    frigateCookies.drop(c)
    const s = obj(await frigateGet(c, "/api/stats"))
    return `Frigate ${str(obj(s.service).version, 30)}`.trim()
  },
  views: {
    async cameras(c, o) {
      const s = obj(await frigateGet(c, "/api/stats"))
      const items: Item[] = Object.entries(obj(s.cameras)).map(([name, v]) => {
        const x = obj(v)
        const fps = num(x.camera_fps)
        return { id: name.slice(0, 64), title: name.slice(0, 64).replace(/_/g, " "), tone: fps > 0 ? "ok" : "down", state: fps > 0 ? `${fps.toFixed(0)} fps` : "No video", meta: [`detect ${num(x.detection_fps).toFixed(1)} fps`] }
      })
      const det = Object.values(obj(s.detectors)).map((d) => num(obj(d).inference_speed)).filter((n) => n > 0)
      return listData(items, o, [{ label: "Cameras", value: String(items.length) }, ...(det.length ? [{ label: "Inference", value: `${det[0].toFixed(1)} ms` }] : []), { label: "Up", value: formatDuration(num(obj(s.service).uptime)) }], "No cameras.", true)
    },
    async events(c, o) {
      const list = arr(await frigateGet(c, "/api/events", { limit: Math.min(50, o.limit) }))
      const items: Item[] = list.map((e) => ({ id: str(e.id, 64), title: cap(str(e.label, 40)), subtitle: str(e.camera, 64).replace(/_/g, " "), tone: "idle", state: `${Math.round(num(e.top_score ?? obj(e.data).top_score) * 100)} %`, when: num(e.start_time) ? new Date(num(e.start_time) * 1000).toISOString() : undefined }))
      return listData(items, o, [], "No events.")
    },
  },
  forget: (c) => frigateCookies.drop(c),
}

// --- Syncthing relay ------------------------------------------------------------------------------------

const syncthingrelay: Adapter = {
  async test(c) {
    const s = await getObj(c, "/status", {}, "Syncthing relay")
    if (s.numActiveSessions === undefined) throw new ServiceError("That doesn't look like a Syncthing relay status page.")
    return "Syncthing relay"
  },
  views: {
    async status(c): Promise<ServiceData> {
      const s = await getObj(c, "/status", {}, "Syncthing relay")
      const rates = arr<number>(s.kbps10s1m5m15m30m60m)
      const stats: Stat[] = [
        { label: "Sessions", value: String(num(s.numActiveSessions)) },
        { label: "Connections", value: String(num(s.numConnections)) },
        { label: "Proxied", value: formatBytes(num(s.bytesProxied)) },
        ...(rates.length ? [{ label: "Now", value: `${Math.round(num(rates[0]))} kbit/s` }] : []),
        { label: "Up", value: formatDuration(num(s.uptimeSeconds)) },
      ]
      return { stats }
    },
  },
}

export const TAIL_NET_ADAPTERS = { opnsense, pfsense, technitium, caddy, gluetun, netdata, prometheus, scrutiny, healthchecks, gatus, wazuh, umami, frigate, syncthingrelay }

