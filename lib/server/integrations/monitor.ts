import type { ActionRef, Item, Meter, ServiceData, Stat, Tone } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes, formatDuration } from "@/lib/utils"
import { ServiceError, arr, basicAuth, expectOk, getJson, iso, num, obj, pct, request, str } from "@/lib/server/integrations/http"
import { loginGuard, param, sessionStore, singleFlight, speed, type Adapter } from "@/lib/server/integrations/types"

const optionalAuth = (c: Connection): Record<string, string> => (c.username || c.password ? { authorization: basicAuth(c.username, c.password) } : {})
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

// --- Uptime Kuma (a published status page; no key) ------------------------------------------------

const KUMA: Record<number, { tone: Tone; state: string }> = {
  0: { tone: "down", state: "Down" },
  1: { tone: "ok", state: "Up" },
  2: { tone: "busy", state: "Pending" },
  3: { tone: "idle", state: "Maintenance" },
}

const uptimekuma: Adapter = {
  async test(c) {
    const r = await request(c, "/api/entry-page")
    if (r.status === 404) throw new ServiceError("That doesn't look like Uptime Kuma.")
    const e = obj(expectOk(r, "Uptime Kuma").json())
    if (!str(e.type)) throw new ServiceError("That doesn't look like Uptime Kuma.")
    return "Uptime Kuma"
  },
  views: {
    async monitors(c, o): Promise<ServiceData> {
      const slug = param(o, "slug")
      const pageR = await request(c, `/api/status-page/${slug}`)
      if (pageR.status === 404) throw new ServiceError(`No published status page “${slug}”.`)
      const page = obj(expectOk(pageR, "Uptime Kuma").json())
      const beats = obj(await getJson(c, `/api/status-page/heartbeat/${slug}`, {}, "Uptime Kuma"))
      const list = obj(beats.heartbeatList)
      const uptime = obj(beats.uptimeList)
      const items: Item[] = []
      for (const g of arr(page.publicGroupList)) {
        for (const m of arr(g.monitorList)) {
          const id = String(num(m.id))
          const hb = arr(list[id])
          const last = hb[hb.length - 1]
          const k = last ? KUMA[num(last.status, -1)] : undefined
          const up = uptime[`${id}_24`]
          items.push({
            id,
            title: str(m.name, 120) || `Monitor ${id}`,
            subtitle: str(g.name, 80),
            tone: k?.tone ?? "idle",
            state: k?.state ?? "No data",
            meta: [last && typeof last.ping === "number" ? `${Math.round(num(last.ping))} ms` : "", typeof up === "number" ? `${(up * 100).toFixed(2)} % (24 h)` : "", last && k?.tone === "down" ? str(last.msg, 120) : ""].filter(Boolean),
            when: last ? iso(str(last.time).replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(str(last.time)) ? "" : "Z")) : undefined,
          })
        }
      }
      const order: Record<Tone, number> = { down: 0, busy: 1, warn: 1, idle: 2, ok: 3 }
      items.sort((a, b) => order[a.tone!] - order[b.tone!] || a.title.localeCompare(b.title))
      const down = items.filter((i) => i.tone === "down").length
      const ups = Object.entries(uptime).filter(([k, v]) => k.endsWith("_24") && typeof v === "number").map(([, v]) => v as number)
      const incident = obj(page.incident)
      const stats: Stat[] = [
        { label: "Up", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}`, tone: down ? "down" : "ok" },
        { label: "Down", value: String(down), tone: down ? "down" : "ok" },
        ...(ups.length ? [{ label: "Uptime (24 h)", value: `${((ups.reduce((a, b) => a + b, 0) / ups.length) * 100).toFixed(2)} %` }] : []),
        ...(str(incident.title) ? [{ label: "Incident", value: str(incident.title, 80), tone: "warn" as Tone }] : []),
      ]
      return { stats, items: items.slice(0, o.limit), more: Math.max(0, items.length - o.limit), empty: "The status page has no monitors." }
    },
  },
}

// --- Glances (REST API v4 or v3) ----------------------------------------------------------------

const glancesApi = sessionStore<string>()

async function glancesBase(c: Connection): Promise<string> {
  const known = glancesApi.get(c)
  if (known) return known
  for (const v of ["4", "3"]) {
    const r = await request(c, `/api/${v}/quicklook`, { headers: optionalAuth(c) })
    if (r.status === 404) continue
    expectOk(r, "Glances")
    glancesApi.set(c, `/api/${v}`)
    return `/api/${v}`
  }
  throw new ServiceError("No Glances API (version 3 or 4) at this address. Is Glances running with -w?")
}

async function glancesGet(c: Connection, path: string): Promise<unknown> {
  return getJson(c, `${await glancesBase(c)}/${path}`, { headers: optionalAuth(c) }, "Glances")
}

const glances: Adapter = {
  async test(c) {
    glancesApi.drop(c)
    const base = await glancesBase(c)
    const sys = obj(await glancesGet(c, "system").catch(() => ({})))
    return `Glances (API ${base.slice(-1)})${str(sys.hostname) ? ` on ${str(sys.hostname, 60)}` : ""}`
  },
  views: {
    async system(c): Promise<ServiceData> {
      const q = obj(await glancesGet(c, "quicklook"))
      const [fs, sensors, uptime, load, mem] = await Promise.allSettled(["fs", "sensors", "uptime", "load", "mem"].map((p) => glancesGet(c, p)))
      const value = <T,>(r: PromiseSettledResult<unknown>, d: T) => (r.status === "fulfilled" ? (r.value as T) : d)
      const m = obj(value(mem, {}))
      const l = obj(value(load, {}))
      const meters: Meter[] = [
        { label: "CPU", percent: num(q.cpu), detail: `${num(q.cpu).toFixed(0)} %${str(q.cpu_name) ? ` · ${str(q.cpu_name, 60)}` : ""}` },
        { label: "Memory", percent: num(q.mem), detail: num(m.total) ? `${formatBytes(num(m.used))} of ${formatBytes(num(m.total))}` : `${num(q.mem).toFixed(0)} %` },
      ]
      if (num(q.swap) > 0) meters.push({ label: "Swap", percent: num(q.swap) })
      const seen = new Set<string>()
      for (const f of arr(value(fs, [])).slice(0, 40)) {
        const mount = str(f.mnt_point, 80)
        if (!num(f.size) || seen.has(mount) || /^\/(snap|run|boot\/efi)\b/.test(mount)) continue
        seen.add(mount)
        if (seen.size > 10) break
        meters.push({ label: mount, percent: num(f.percent, pct(num(f.used), num(f.size))), detail: `${formatBytes(num(f.used))} of ${formatBytes(num(f.size))}` })
      }
      const items: Item[] = arr(value(sensors, []))
        .filter((s) => /temperature/.test(str(s.type)) && typeof s.value === "number" && num(s.value) > 0)
        .slice(0, 12)
        .map((s, i) => {
          const v = num(s.value)
          const tone: Tone = num(s.critical) && v >= num(s.critical) ? "down" : num(s.warning) && v >= num(s.warning) ? "warn" : "ok"
          return { id: `t${i}`, title: str(s.label, 80) || "Sensor", tone, state: `${v.toFixed(0)} °${str(s.unit, 2) === "F" ? "F" : "C"}` }
        })
      const up = value<unknown>(uptime, "")
      const stats: Stat[] = [
        { label: "CPU", value: `${num(q.cpu).toFixed(0)} %` },
        { label: "Memory", value: `${num(q.mem).toFixed(0)} %` },
        ...(l.min1 !== undefined ? [{ label: "Load", value: `${num(l.min1).toFixed(2)} / ${num(l.min5).toFixed(2)} / ${num(l.min15).toFixed(2)}` }] : []),
        ...(typeof up === "string" && up ? [{ label: "Up", value: up.slice(0, 40).replace(/:\d\d$/, "") }] : []),
      ]
      return { stats, meters, items }
    },
  },
  forget: (c) => glancesApi.drop(c),
}

// --- Beszel (PocketBase; email and password) ----------------------------------------------------

const beszelToken = sessionStore<string>()
const beszelGuard = loginGuard()
const beszelLogin = singleFlight<string>()

async function beszelAuth(c: Connection): Promise<string> {
  const known = beszelToken.get(c)
  if (known) return known
  return beszelLogin(c, async () => {
    beszelGuard.check(c)
    // Regular users first; the PocketBase superuser (0.23 and newer) as a second try.
    for (const coll of ["users", "_superusers"]) {
      const r = await request(c, `/api/collections/${coll}/auth-with-password`, { json: { identity: c.username.trim(), password: c.password } })
      if (r.status === 400 || r.status === 404) continue
      const token = str(obj(expectOk(r, "Beszel").json()).token, 4000)
      if (!token || /[\r\n]/.test(token)) throw new ServiceError("Beszel sent something unexpected.")
      beszelGuard.ok(c)
      beszelToken.set(c, token)
      return token
    }
    const msg = "Beszel refused the email or password."
    beszelGuard.fail(c, msg)
    throw new ServiceError(msg, 401)
  })
}

async function beszelGet(c: Connection, path: string, query?: Record<string, string | number>): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await beszelAuth(c)
    const r = await request(c, path, { headers: { authorization: token }, query })
    if ((r.status === 401 || r.status === 403) && attempt === 0) {
      beszelToken.drop(c)
      continue
    }
    return obj(expectOk(r, "Beszel").json())
  }
  throw new ServiceError("Beszel refused the login.")
}

const BESZEL: Record<string, { tone: Tone; state: string }> = {
  up: { tone: "ok", state: "Up" },
  down: { tone: "down", state: "Down" },
  paused: { tone: "idle", state: "Paused" },
  pending: { tone: "busy", state: "Pending" },
}

const beszel: Adapter = {
  async test(c) {
    beszelToken.drop(c)
    const list = await beszelGet(c, "/api/collections/systems/records", { perPage: 1 })
    return `Beszel, ${num(list.totalItems)} system${num(list.totalItems) === 1 ? "" : "s"}`
  },
  views: {
    async systems(c, o): Promise<ServiceData> {
      const list = await beszelGet(c, "/api/collections/systems/records", { perPage: 200, sort: "name" })
      const order: Record<Tone, number> = { down: 0, busy: 1, warn: 1, ok: 2, idle: 3 }
      const items: Item[] = arr(list.items)
        .map((s) => {
          const i = obj(s.info)
          const k = BESZEL[str(s.status)] ?? { tone: "idle" as Tone, state: cap(str(s.status, 20)) || "Unknown" }
          return {
            id: str(s.id, 40),
            title: str(s.name, 120) || str(s.host, 120),
            subtitle: str(s.host, 120),
            tone: k.tone,
            state: k.state,
            progress: s.status === "up" ? num(i.cpu) : undefined,
            meta:
              s.status === "up"
                ? [`CPU ${num(i.cpu).toFixed(0)} %`, `RAM ${num(i.mp).toFixed(0)} %`, `Disk ${num(i.dp).toFixed(0)} %`, num(i.b) ? `${num(i.b).toFixed(1)} MB/s` : "", num(i.u) ? `up ${formatDuration(num(i.u))}` : ""].filter(Boolean)
                : [],
          } satisfies Item
        })
        .sort((a, b) => order[a.tone] - order[b.tone] || a.title.localeCompare(b.title))
      const up = items.filter((i) => i.tone === "ok").length
      const down = items.filter((i) => i.tone === "down").length
      return {
        stats: [
          { label: "Up", value: `${up} / ${items.length}`, tone: down ? "down" : "ok" },
          { label: "Down", value: String(down), tone: down ? "down" : "ok" },
        ],
        items: items.slice(0, o.limit),
        more: Math.max(0, items.length - o.limit),
        empty: "No systems.",
      }
    },
  },
  forget: (c) => beszelToken.drop(c),
}

// --- Dash. (open API) -------------------------------------------------------------------------------

const dashdot: Adapter = {
  async test(c) {
    const info = obj(await getJson(c, "/info", {}, "Dash."))
    const os = obj(info.os)
    if (!str(os.distro) && !str(os.platform)) throw new ServiceError("That doesn't look like Dash.")
    return `Dash. on ${str(os.distro, 40) || str(os.platform, 40)} ${str(os.release, 20)}`.trim()
  },
  views: {
    async system(c): Promise<ServiceData> {
      const info = obj(await getJson(c, "/info", {}, "Dash."))
      const [cpu, ram, storage, net] = await Promise.allSettled(["/load/cpu", "/load/ram", "/load/storage", "/load/network"].map((p) => getJson(c, p, {}, "Dash.")))
      const v = (r: PromiseSettledResult<unknown>) => (r.status === "fulfilled" ? r.value : undefined)
      const cores = arr(v(cpu))
      const cpuLoad = cores.length ? cores.reduce((a, x) => a + num(x.load), 0) / cores.length : 0
      const temps = cores.map((x) => num(x.temp)).filter((t) => t > 0)
      const ramSize = num(obj(info.ram).size)
      const ramUsed = num(obj(v(ram)).load)
      const meters: Meter[] = [
        { label: "CPU", percent: cpuLoad, detail: `${cpuLoad.toFixed(0)} % · ${cores.length} threads${temps.length ? ` · ${Math.max(...temps).toFixed(0)} °C` : ""}` },
        ...(ramSize ? [{ label: "Memory", percent: pct(ramUsed, ramSize), detail: `${formatBytes(ramUsed)} of ${formatBytes(ramSize)}` }] : []),
      ]
      const used = arr<unknown>(v(storage))
      arr(info.storage).slice(0, 10).forEach((s, i) => {
        const size = num(s.size)
        const u = typeof used[i] === "number" ? (used[i] as number) : num(obj(used[i]).load)
        const disk = obj(arr(s.disks)[0])
        if (size > 0) meters.push({ label: [str(disk.brand, 30), str(disk.device, 30)].filter(Boolean).join(" ") || `Storage ${i + 1}`, percent: pct(u, size), detail: `${formatBytes(u)} of ${formatBytes(size)}` })
      })
      const n = obj(v(net))
      const os = obj(info.os)
      return {
        stats: [
          { label: "CPU", value: `${cpuLoad.toFixed(0)} %` },
          ...(ramSize ? [{ label: "Memory", value: `${pct(ramUsed, ramSize).toFixed(0)} %` }] : []),
          ...(n.up !== undefined ? [{ label: "Network", value: `↑ ${speed(num(n.up))} ↓ ${speed(num(n.down))}` }] : []),
          ...(num(os.uptime) ? [{ label: "Up", value: formatDuration(num(os.uptime)) }] : []),
        ],
        meters,
      }
    },
  },
}

// --- Speedtest Tracker (API v1, bearer token) ---------------------------------------------------

const stHeaders = (c: Connection) => ({ authorization: `Bearer ${c.apiKey.trim()}` })
const mbit = (bits: number) => `${(bits / 1e6).toFixed(bits >= 1e8 ? 0 : 1)} Mbit/s`
const RUN: ActionRef = { id: "run", label: "Run a test", icon: "refresh", confirm: "Run now?" }

async function latestResult(c: Connection) {
  const r = await request(c, "/api/v1/results/latest", { headers: stHeaders(c) })
  if (r.status === 403) throw new ServiceError("The token needs the “Read results” ability.", 403)
  if (r.status === 404) {
    // 404 with JSON means "no result yet"; without, there is no API v1 here.
    const body = (() => {
      try {
        return obj(r.json())
      } catch {
        return null
      }
    })()
    if (body && !body.data) return null
    throw new ServiceError("No Speedtest Tracker API v1 at this address (version 1.0 or newer?).", 404)
  }
  return obj(obj(expectOk(r, "Speedtest Tracker").json()).data)
}

const speedtest: Adapter = {
  async test(c) {
    await latestResult(c)
    return "Speedtest Tracker"
  },
  views: {
    async latest(c): Promise<ServiceData> {
      const d = await latestResult(c)
      if (!d) return { empty: "No test has run yet.", actions: [RUN] }
      const down = num(d.download_bits) || num(d.download) * 8
      const up = num(d.upload_bits) || num(d.upload) * 8
      const failed = str(d.status) === "failed"
      const server = obj(obj(d.data).server)
      return {
        stats: [
          { label: "Download", value: mbit(down), tone: failed ? "down" : undefined },
          { label: "Upload", value: mbit(up) },
          { label: "Ping", value: `${num(d.ping).toFixed(1)} ms` },
          ...(d.healthy === false ? [{ label: "Health", value: "Below threshold", tone: "warn" as Tone }] : []),
        ],
        items: [
          {
            id: String(num(d.id)),
            title: str(server.name, 80) || str(d.server_name, 80) || "Latest test",
            subtitle: str(server.location, 80) || str(d.service, 40),
            tone: failed ? "down" : d.healthy === false ? "warn" : "ok",
            state: failed ? "Failed" : cap(str(d.status, 20)) || "Done",
            when: iso(d.created_at),
          },
        ],
        actions: [RUN],
      }
    },
  },
  actions: {
    run: {
      views: ["latest"],
      target: false,
      async run(c) {
        const r = await request(c, "/api/v1/speedtests/run", { method: "POST", headers: stHeaders(c), json: {} })
        if (r.status === 403) throw new ServiceError("The token needs the “Run speedtest” ability.", 403)
        expectOk(r, "Speedtest Tracker")
        return "Test started: the result shows up in a minute or two."
      },
    },
  },
}
// --- What's Up Docker ------------------------------------------------------------------------------

const WUD_ID = /^[\w-]{1,80}$/
const WUD_CHECK: ActionRef = { id: "check", label: "Check now", icon: "refresh" }
const WUD_UPDATE: ActionRef = { id: "update", label: "Update", icon: "download", confirm: "Update now?" }

/** A container that WUD watches. */
async function wudContainer(c: Connection, id: string) {
  const x = arr(await getJson(c, "/api/containers", { headers: optionalAuth(c) }, "What's Up Docker")).find((x) => x.id === id)
  if (!x) throw new ServiceError("WUD doesn't watch that container any more.")
  return x
}

const wud: Adapter = {
  async test(c) {
    const app = obj(await getJson(c, "/api/app", { headers: optionalAuth(c) }, "What's Up Docker"))
    if (!str(app.version)) throw new ServiceError("That doesn't look like What's Up Docker.")
    return `What's Up Docker ${str(app.version, 30)}`
  },
  views: {
    async updates(c, o): Promise<ServiceData> {
      const list = arr(await getJson(c, "/api/containers", { headers: optionalAuth(c) }, "What's Up Docker"))
      const items: Item[] = list
        .map((x) => {
          const image = obj(x.image)
          const tag = str(obj(image.tag).value, 80)
          const kind = obj(x.updateKind)
          const update = x.updateAvailable === true
          return {
            id: str(x.id, 80),
            title: str(x.displayName, 120) || str(x.name, 120),
            subtitle: `${str(image.name, 120)}${tag ? `:${tag}` : ""}`,
            tone: (update ? "warn" : "ok") as Tone,
            state: update ? (kind.kind === "digest" ? "New digest" : "Update") : "Current",
            meta: update && kind.kind === "tag" ? [`${str(kind.localValue, 40)} → ${str(kind.remoteValue, 40)}`, str(kind.semverDiff, 20)].filter(Boolean) : [],
            actions: WUD_ID.test(str(x.id)) ? (update ? [WUD_UPDATE, WUD_CHECK] : [WUD_CHECK]) : undefined,
          }
        })
        .sort((a, b) => (a.tone === b.tone ? a.title.localeCompare(b.title) : a.tone === "warn" ? -1 : 1))
      const updates = items.filter((i) => i.tone === "warn").length
      return {
        stats: [
          { label: "Containers", value: String(items.length) },
          { label: "Updates", value: String(updates), tone: updates ? "warn" : "ok" },
        ],
        items: items.slice(0, o.limit),
        more: Math.max(0, items.length - o.limit),
        empty: "No containers watched.",
      }
    },
  },
  actions: {
    check: {
      views: ["updates"],
      target: true,
      targetPattern: WUD_ID,
      async run(c, target) {
        const x = await wudContainer(c, target!)
        expectOk(await request(c, `/api/containers/${encodeURIComponent(target!)}/watch`, { method: "POST", headers: optionalAuth(c), timeoutMs: 60_000 }), "What's Up Docker")
        return `Checked ${str(x.displayName, 80) || str(x.name, 80)}.`
      },
    },
    update: {
      views: ["updates"],
      target: true,
      targetPattern: WUD_ID,
      async run(c, target) {
        const x = await wudContainer(c, target!)
        // WUD updates through a trigger of type docker (or dockercompose) set up for the container.
        const triggers = arr(await getJson(c, `/api/containers/${encodeURIComponent(target!)}/triggers`, { headers: optionalAuth(c) }, "What's Up Docker"))
        const t = triggers.find((t) => /^(docker|dockercompose)$/i.test(str(t.type)) && /^[\w.-]{1,60}$/.test(str(t.name)))
        if (!t) throw new ServiceError("WUD has no docker or dockercompose trigger for this container. Set one up in WUD to update from here.")
        expectOk(await request(c, `/api/containers/${encodeURIComponent(target!)}/triggers/${encodeURIComponent(str(t.type))}/${encodeURIComponent(str(t.name))}`, { method: "POST", headers: optionalAuth(c), timeoutMs: 120_000 }), "What's Up Docker")
        return `Updating ${str(x.displayName, 80) || str(x.name, 80)}.`
      },
    },
  },
}

// --- PeaNUT (NUT) ---------------------------------------------------------------------------------

/** NUT status flags (ups.status, e.g. "OL CHRG"). */
function upsState(status: string): { tone: Tone; state: string } {
  const f = status.split(/\s+/)
  if (f.includes("LB")) return { tone: "down", state: "Low battery" }
  if (f.includes("OB")) return { tone: "warn", state: "On battery" }
  if (f.includes("RB")) return { tone: "warn", state: "Replace battery" }
  if (f.includes("OFF")) return { tone: "down", state: "Off" }
  if (f.includes("CHRG")) return { tone: "busy", state: "Charging" }
  if (f.includes("OL")) return { tone: "ok", state: "Online" }
  return { tone: "idle", state: status.slice(0, 30) || "Unknown" }
}

async function upsList(c: Connection): Promise<Array<{ name: string; v: Record<string, unknown> }>> {
  const body = await getJson(c, "/api/v1/devices", { headers: optionalAuth(c), query: { meta: "true" } }, "PeaNUT")
  if (Array.isArray(body)) return body.map((v, i) => ({ name: str(obj(v)["peanut.device_id"], 60) || str(obj(v)["device.model"], 60) || `UPS ${i + 1}`, v: obj(v) }))
  // Older versions: { name: { vars } }
  return Object.entries(obj(body)).map(([name, v]) => ({ name: name.slice(0, 60), v: obj(v) }))
}

const peanut: Adapter = {
  async test(c) {
    const list = await upsList(c)
    return `PeaNUT, ${list.length} UPS`
  },
  views: {
    async ups(c): Promise<ServiceData> {
      const list = await upsList(c)
      const meters: Meter[] = []
      const items: Item[] = list.slice(0, 10).map(({ name, v }, i) => {
        const s = upsState(str(v["ups.status"], 40))
        const charge = v["battery.charge"]
        const load = v["ups.load"]
        if (charge !== undefined) meters.push({ label: `${name} battery`, percent: num(charge), detail: `${num(charge).toFixed(0)} %` })
        if (load !== undefined) meters.push({ label: `${name} load`, percent: num(load), detail: `${num(load).toFixed(0)} %${v["ups.realpower.nominal"] !== undefined ? ` of ${num(v["ups.realpower.nominal"])} W` : ""}` })
        return {
          id: `u${i}`,
          title: name,
          subtitle: [str(v["device.mfr"] ?? v["ups.mfr"], 40), str(v["device.model"] ?? v["ups.model"], 60)].filter(Boolean).join(" "),
          tone: s.tone,
          state: s.state,
          meta: [
            num(v["battery.runtime"]) ? `${formatDuration(num(v["battery.runtime"]))} runtime` : "",
            v["input.voltage"] !== undefined ? `in ${num(v["input.voltage"]).toFixed(0)} V` : "",
            v["output.voltage"] !== undefined ? `out ${num(v["output.voltage"]).toFixed(0)} V` : "",
          ].filter(Boolean),
        }
      })
      const first = items[0]
      return {
        stats: first ? [{ label: "Status", value: first.state!, tone: first.tone }, ...(list[0].v["battery.runtime"] !== undefined ? [{ label: "Runtime", value: formatDuration(num(list[0].v["battery.runtime"])) }] : [])] : [],
        meters,
        items,
        empty: "No UPS found.",
      }
    },
  },
}

export const MONITOR_ADAPTERS = { uptimekuma, glances, beszel, dashdot, speedtest, wud, peanut }
