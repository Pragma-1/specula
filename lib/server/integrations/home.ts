import { PICK_MAX, type ActionRef, type Item, type Meter, type PickOption, type Picture, type ServiceData, type Tone } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes, formatDuration } from "@/lib/utils"
import { ServiceError, arr, basicAuth, expectOk, getJson, iso, num, obj, pct, request, str } from "@/lib/server/integrations/http"
import { loginGuard, mapLimit, param, paramList, sessionStore, type ActionDef, type Adapter, type ViewOptions } from "@/lib/server/integrations/types"

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

// --- Home Assistant (REST API, long-lived access token) -------------------------------------------

const ha = (c: Connection) => ({ authorization: `Bearer ${c.apiKey.trim()}` })
const ENTITY = /^[a-z_]{1,40}\.[a-z0-9_]{1,120}$/

/** Domains with an on/off switch, and those that are run (or pressed). */
const SWITCHABLE = new Set(["light", "switch", "fan", "input_boolean", "siren", "humidifier", "automation", "remote", "climate", "media_player"])
const HA_ACTIONS: Record<string, ActionRef> = {
  "turn-on": { id: "turn-on", label: "Turn on", icon: "toggle-off", confirm: "Turn on?" },
  "turn-off": { id: "turn-off", label: "Turn off", icon: "toggle-on", confirm: "Turn off?" },
  trigger: { id: "trigger", label: "Run now", icon: "zap", confirm: "Run it?" },
  run: { id: "run", label: "Run", icon: "play", confirm: "Run it?" },
  press: { id: "press", label: "Press", icon: "zap", confirm: "Press?" },
  open: { id: "open", label: "Open", icon: "play", confirm: "Open?" },
  close: { id: "close", label: "Close", icon: "stop", confirm: "Close?" },
  lock: { id: "lock", label: "Lock", icon: "shield", confirm: "Lock?" },
  unlock: { id: "unlock", label: "Unlock", icon: "shield-off", confirm: "Unlock?" },
  "media-play": { id: "media-play", label: "Play", icon: "play" },
  "media-pause": { id: "media-pause", label: "Pause", icon: "pause" },
  "media-next": { id: "media-next", label: "Next", icon: "skip" },
}

/** Bounds of a numeric entity or thermostat, from its attributes. */
function haRange(domain: string, a: Record<string, unknown>) {
  if (domain === "climate") return { min: num(a.min_temp, 7), max: num(a.max_temp, 35), step: num(a.target_temp_step, 0) || 0.5, unit: str(a.temperature_unit, 4) || "°" }
  return { min: num(a.min, 0), max: num(a.max, 100), step: num(a.step, 1) || 1, unit: str(a.unit_of_measurement, 10) || undefined }
}

function haActions(domain: string, state: string, a: Record<string, unknown> = {}): ActionRef[] | undefined {
  if (state === "unavailable") return undefined
  if (domain === "climate") {
    const rg = haRange(domain, a)
    const set: ActionRef = { id: "set-temp", label: "Set temperature", icon: "thermometer", input: { kind: "number", label: "Target temperature", min: rg.min, max: rg.max, step: rg.step, unit: rg.unit, value: typeof a.temperature === "number" ? a.temperature : undefined } }
    return [set, state === "off" ? HA_ACTIONS["turn-on"] : HA_ACTIONS["turn-off"]]
  }
  if (domain === "media_player") {
    if (state === "off") return [HA_ACTIONS["turn-on"]]
    const vol: ActionRef = { id: "volume", label: "Volume", icon: "volume", input: { kind: "number", label: "Volume", min: 0, max: 100, step: 1, unit: "%", value: typeof a.volume_level === "number" ? Math.round(a.volume_level * 100) : undefined } }
    return [state === "playing" ? HA_ACTIONS["media-pause"] : HA_ACTIONS["media-play"], HA_ACTIONS["media-next"], vol]
  }
  if (domain === "number" || domain === "input_number") {
    const rg = haRange(domain, a)
    const n = Number(state)
    return [{ id: "set-value", label: "Set value", icon: "gauge", input: { kind: "number", label: "Value", min: rg.min, max: rg.max, step: rg.step, unit: rg.unit, value: Number.isFinite(n) ? n : undefined } }]
  }
  if (domain === "select" || domain === "input_select") {
    const options = arr<string>(a.options).filter((x) => typeof x === "string").map((x) => x.slice(0, 100)).slice(0, 50)
    return options.length ? [{ id: "select", label: "Choose", icon: "list", input: { kind: "choice", label: "Option", options, value: options.includes(state) ? state : options[0] } }] : undefined
  }
  if (SWITCHABLE.has(domain)) {
    const toggle = state === "on" ? HA_ACTIONS["turn-off"] : state === "off" ? HA_ACTIONS["turn-on"] : undefined
    return [...(domain === "automation" ? [HA_ACTIONS.trigger] : []), ...(toggle ? [toggle] : [])]
  }
  if (domain === "script" || domain === "scene") return [HA_ACTIONS.run]
  if (domain === "button" || domain === "input_button") return [HA_ACTIONS.press]
  if (domain === "cover") return state === "closed" ? [HA_ACTIONS.open] : state === "open" ? [HA_ACTIONS.close] : [HA_ACTIONS.open, HA_ACTIONS.close]
  if (domain === "lock") return state === "locked" ? [HA_ACTIONS.unlock] : state === "unlocked" ? [HA_ACTIONS.lock] : undefined
  return undefined
}

function haTone(domain: string, state: string, deviceClass: string): Tone | undefined {
  if (state === "unavailable") return "down"
  if (state === "unknown") return "idle"
  if (domain === "binary_sensor" && ["problem", "smoke", "gas", "moisture", "safety", "tamper", "carbon_monoxide"].includes(deviceClass)) return state === "on" ? "down" : "ok"
  if (["on", "open", "unlocked", "home", "playing"].includes(state)) return domain === "lock" ? "warn" : "ok"
  if (["off", "closed", "locked", "not_home", "idle", "paused", "standby"].includes(state)) return "idle"
  if (["opening", "closing", "locking", "unlocking", "buffering"].includes(state)) return "busy"
  return undefined
}

function haState(e: Record<string, unknown>): string {
  const a = obj(e.attributes)
  const state = str(e.state, 80)
  const unit = str(a.unit_of_measurement, 20)
  if (state === "unavailable") return "Unavailable"
  if (unit && state !== "unknown") {
    const n = Number(state)
    return `${Number.isFinite(n) && !Number.isInteger(n) ? Number(n.toFixed(2)) : state} ${unit}`
  }
  if (str(a.device_class) === "timestamp") return state
  return cap(state.replace(/_/g, " "))
}

/** An action on one of the block's own entities, of a domain that supports it. */
function haAction(id: string, calls: Record<string, string>): ActionDef {
  return {
    views: ["entities"],
    target: true,
    targetPattern: ENTITY,
    async run(c, target, o) {
      const entity = target!
      if (!paramList(o, "entities").includes(entity)) throw new ServiceError("That entity isn't in this block.")
      const domain = entity.split(".")[0]
      const service = calls[domain]
      if (!service) throw new ServiceError("That entity can't do this.")
      const r = await request(c, `/api/services/${domain}/${service}`, { method: "POST", headers: ha(c), json: { entity_id: entity } })
      expectOk(r, "Home Assistant")
      return `${HA_ACTIONS[id].label}: ${entity}.`
    },
  }
}

/** The entity's current state, for an action that must check its bounds or options. */
async function haEntity(c: Connection, o: ViewOptions, entity: string) {
  if (!paramList(o, "entities").includes(entity)) throw new ServiceError("That entity isn't in this block.")
  const r = await request(c, `/api/states/${entity}`, { headers: ha(c), maxBytes: 512 * 1024 })
  if (r.status === 404) throw new ServiceError("Home Assistant doesn't know that entity.")
  return obj(expectOk(r, "Home Assistant").json())
}

async function haCall(c: Connection, domain: string, service: string, data: Record<string, unknown>) {
  expectOk(await request(c, `/api/services/${domain}/${service}`, { method: "POST", headers: ha(c), json: data }), "Home Assistant")
}

/** An action that takes a number: checked against the entity's own range, then sent. */
function haNumber(id: string, domains: string[], send: (c: Connection, entity: string, domain: string, v: number) => Promise<string>, range: (domain: string, a: Record<string, unknown>) => { min: number; max: number }): ActionDef {
  return {
    views: ["entities"],
    target: true,
    targetPattern: ENTITY,
    value: { kind: "number", min: -10_000, max: 100_000 },
    async run(c, target, o, v) {
      const domain = target!.split(".")[0]
      if (!domains.includes(domain)) throw new ServiceError("That entity can't do this.")
      const e = await haEntity(c, o, target!)
      const rg = range(domain, obj(e.attributes))
      const n = Number(v)
      if (n < rg.min || n > rg.max) throw new ServiceError(`Enter a value from ${rg.min} to ${rg.max}.`)
      return send(c, target!, domain, n)
    },
  }
}

/** Every entity, for the picker: ID, name, type and state only (attributes can hold camera tokens and the like). */
async function haEntities(c: Connection): Promise<PickOption[]> {
  // Big installs answer with many megabytes of attributes.
  const r = await request(c, "/api/states", { headers: ha(c), maxBytes: 32 * 1024 * 1024 })
  const out: PickOption[] = []
  for (const raw of arr(expectOk(r, "Home Assistant").json())) {
    const e = obj(raw)
    const id = str(e.entity_id, 161)
    if (!ENTITY.test(id)) continue
    const a = obj(e.attributes)
    out.push({ value: id, label: str(a.friendly_name, 120) || id, group: id.split(".")[0], detail: str(e.state, 40) || undefined })
    if (out.length >= PICK_MAX) break
  }
  return out.sort((x, y) => x.group.localeCompare(y.group) || x.label.localeCompare(y.label) || x.value.localeCompare(y.value))
}

const homeassistant: Adapter = {
  async test(c) {
    const cfg = obj(await getJson(c, "/api/config", { headers: ha(c) }, "Home Assistant"))
    if (!str(cfg.version)) throw new ServiceError("That doesn't look like Home Assistant.")
    return `Home Assistant ${str(cfg.version, 40)}${str(cfg.location_name) ? ` (${str(cfg.location_name, 60)})` : ""}`
  },
  options: { entities: haEntities },
  views: {
    async entities(c, o): Promise<ServiceData> {
      const ids = paramList(o, "entities").filter((id) => ENTITY.test(id))
      const states = await mapLimit(ids, 6, async (id) => {
        const r = await request(c, `/api/states/${id}`, { headers: ha(c), maxBytes: 512 * 1024 })
        if (r.status === 404) return null
        return obj(expectOk(r, "Home Assistant").json())
      })
      const items: Item[] = ids.map((id, i) => {
        const e = states[i]
        if (!e) return { id, title: id, tone: "down", state: "Not found" }
        const domain = id.split(".")[0]
        const a = obj(e.attributes)
        const state = str(e.state, 80)
        return {
          id,
          title: str(a.friendly_name, 120) || id,
          subtitle: id,
          tone: haTone(domain, state, str(a.device_class)),
          state: haState(e),
          when: domain === "automation" || domain === "script" ? iso(a.last_triggered) : undefined,
          actions: haActions(domain, state, a),
        }
      })
      return { items, empty: "Add entities in the block's settings." }
    },
  },
  actions: {
    "turn-on": haAction("turn-on", Object.fromEntries([...SWITCHABLE].map((d) => [d, "turn_on"]))),
    "turn-off": haAction("turn-off", Object.fromEntries([...SWITCHABLE].map((d) => [d, "turn_off"]))),
    trigger: haAction("trigger", { automation: "trigger" }),
    run: haAction("run", { script: "turn_on", scene: "turn_on" }),
    press: haAction("press", { button: "press", input_button: "press" }),
    open: haAction("open", { cover: "open_cover" }),
    close: haAction("close", { cover: "close_cover" }),
    lock: haAction("lock", { lock: "lock" }),
    unlock: haAction("unlock", { lock: "unlock" }),
    "media-play": haAction("media-play", { media_player: "media_play" }),
    "media-pause": haAction("media-pause", { media_player: "media_pause" }),
    "media-next": haAction("media-next", { media_player: "media_next_track" }),
    "set-temp": haNumber(
      "set-temp",
      ["climate"],
      async (c, entity, _d, v) => {
        await haCall(c, "climate", "set_temperature", { entity_id: entity, temperature: v })
        return `${entity}: set to ${v}°.`
      },
      (d, a) => haRange(d, a),
    ),
    volume: haNumber(
      "volume",
      ["media_player"],
      async (c, entity, _d, v) => {
        await haCall(c, "media_player", "volume_set", { entity_id: entity, volume_level: Math.round(v) / 100 })
        return `${entity}: volume ${Math.round(v)} %.`
      },
      () => ({ min: 0, max: 100 }),
    ),
    "set-value": haNumber(
      "set-value",
      ["number", "input_number"],
      async (c, entity, domain, v) => {
        await haCall(c, domain, "set_value", { entity_id: entity, value: v })
        return `${entity}: ${v}.`
      },
      (d, a) => haRange(d, a),
    ),
    select: {
      views: ["entities"],
      target: true,
      targetPattern: ENTITY,
      value: { kind: "choice" },
      async run(c, target, o, v) {
        const domain = target!.split(".")[0]
        if (domain !== "select" && domain !== "input_select") throw new ServiceError("That entity can't do this.")
        const e = await haEntity(c, o, target!)
        if (!arr<string>(obj(e.attributes).options).includes(String(v))) throw new ServiceError("That isn't one of its options.")
        await haCall(c, domain, "select_option", { entity_id: target, option: String(v) })
        return `${target}: ${String(v)}.`
      },
    },
  },
}

// --- UniFi Network (official Integration API, API key) --------------------------------------------

const unifiHeaders = (c: Connection) => ({ "x-api-key": c.apiKey.trim() })
/** UniFi OS consoles and UniFi OS Server serve the API below /proxy/network; plain controllers don't. */
const unifiPrefix = sessionStore<string>()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

async function unifiBase(c: Connection): Promise<string> {
  const known = unifiPrefix.get(c)
  if (known !== undefined) return known
  for (const p of ["/proxy/network/integration", "/integration"]) {
    const r = await request(c, `${p}/v1/info`, { headers: unifiHeaders(c) })
    if (r.status === 404) continue
    expectOk(r, "UniFi")
    if (!str(obj(r.json()).applicationVersion)) continue
    unifiPrefix.set(c, p)
    return p
  }
  throw new ServiceError("No UniFi Network API (9.0 or newer) at this address. Use the console's address, e.g. https://10.0.0.1 or https://host:11443 for UniFi OS Server.")
}

async function unifiGet(c: Connection, path: string, query?: Record<string, string | number>) {
  return obj(await getJson(c, `${await unifiBase(c)}${path}`, { headers: unifiHeaders(c), query }, "UniFi"))
}

/** All records of a list, a page of 200 at a time (at most 1000). */
async function unifiAll(c: Connection, path: string) {
  const out: Record<string, unknown>[] = []
  let total = Infinity
  for (let offset = 0; offset < Math.min(total, 1000); offset += 200) {
    const page = await unifiGet(c, path, { offset, limit: 200 })
    const data = arr(page.data)
    out.push(...data)
    total = num(page.totalCount, out.length)
    if (data.length < 200) break
  }
  return { list: out, total: Math.max(total === Infinity ? out.length : total, out.length) }
}

async function unifiSite(c: Connection, o: ViewOptions): Promise<string> {
  const sites = arr((await unifiGet(c, "/v1/sites", { limit: 200 })).data)
  const want = param(o, "site").toLowerCase()
  const site = want ? sites.find((s) => str(s.name).toLowerCase() === want || str(s.internalReference).toLowerCase() === want) : sites[0]
  if (!site) throw new ServiceError(want ? `No site “${param(o, "site")}”. Sites: ${sites.map((s) => str(s.name, 40)).join(", ").slice(0, 200)}` : "The API key sees no site.")
  const id = str(site.id, 40)
  if (!UUID.test(id)) throw new ServiceError("UniFi sent something unexpected.")
  return id
}

const DEVICE_TONE: Record<string, Tone> = { ONLINE: "ok", OFFLINE: "down", CONNECTION_INTERRUPTED: "down", ISOLATED: "down", PENDING_ADOPTION: "warn" }
const RESTART: ActionRef = { id: "restart", label: "Restart", icon: "rotate", confirm: "Restart?" }

function deviceItem(d: Record<string, unknown>): Item {
  const state = str(d.state, 40)
  const features = arr<string>(d.features).map(String)
  return {
    id: str(d.id, 40),
    title: str(d.name, 120) || str(d.macAddress, 20),
    subtitle: [str(d.model, 60), str(d.ipAddress, 45)].filter(Boolean).join(" · "),
    tone: DEVICE_TONE[state] ?? "busy",
    state: cap(state.toLowerCase().replace(/_/g, " ")) || "Unknown",
    meta: [str(d.firmwareVersion, 30) ? `firmware ${str(d.firmwareVersion, 30)}` : "", d.firmwareUpdatable === true ? "update available" : "", features.includes("accessPoint") ? "access point" : features.includes("switching") ? "switch" : features.includes("gateway") ? "gateway" : ""].filter(Boolean),
    actions: state === "ONLINE" && UUID.test(str(d.id)) ? [RESTART] : undefined,
  }
}

const PORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d{1,3}$/
const POWER_CYCLE: ActionRef = { id: "power-cycle", label: "Power cycle", icon: "plug", confirm: "Cut power?" }
const VOUCHER_CREATE: ActionRef = { id: "voucher-create", label: "New voucher", icon: "ticket", input: { kind: "number", label: "Valid for", min: 1, max: 8760, step: 1, unit: "hours", value: 24 } }
const VOUCHER_DELETE: ActionRef = { id: "voucher-delete", label: "Delete voucher", icon: "trash", confirm: "Delete it?" }
/** 1234567890 → 12345-67890, as UniFi prints them. */
const voucherCode = (code: string) => (/^\d{10}$/.test(code) ? `${code.slice(0, 5)}-${code.slice(5)}` : code)

/** The PoE ports of the site's switches (at most 10 switches), as items. */
async function poePorts(c: Connection, site: string, only?: string[]): Promise<Item[]> {
  const { list } = await unifiAll(c, `/v1/sites/${site}/devices`)
  const switches = list.filter((d) => UUID.test(str(d.id)) && arr<string>(d.features).map(String).includes("switching") && (!only || only.includes(str(d.id)))).slice(0, 10)
  const details = await mapLimit(switches, 4, (d) => unifiGet(c, `/v1/sites/${site}/devices/${str(d.id)}`).catch(() => ({}) as Record<string, unknown>))
  const items: Item[] = []
  switches.forEach((d, i) => {
    for (const p of arr(obj(details[i].interfaces).ports)) {
      const poe = obj(p.poe)
      if (!Object.keys(poe).length || poe.enabled === false) continue
      const idx = num(p.idx, -1)
      if (!Number.isInteger(idx) || idx < 0 || idx > 999) continue
      const up = str(p.state) === "UP"
      items.push({
        id: `${str(d.id)}:${idx}`,
        title: `${str(d.name, 80) || "Switch"} · Port ${idx}`,
        subtitle: [str(poe.standard, 20), str(poe.type, 20)].filter(Boolean).join(" · ") || undefined,
        tone: up ? "ok" : "idle",
        state: up ? (num(p.speedMbps) ? `Up, ${num(p.speedMbps)} Mbit/s` : "Up") : "Down",
        meta: [str(poe.state) ? `PoE ${str(poe.state, 20).toLowerCase()}` : ""].filter(Boolean),
        actions: [POWER_CYCLE],
      })
    }
  })
  return items
}

const unifi: Adapter = {
  async test(c) {
    unifiPrefix.drop(c)
    const base = await unifiBase(c)
    const info = obj(await getJson(c, `${base}/v1/info`, { headers: unifiHeaders(c) }, "UniFi"))
    const sites = arr((await unifiGet(c, "/v1/sites", { limit: 200 })).data)
    return `UniFi Network ${str(info.applicationVersion, 30)}, ${sites.length} site${sites.length === 1 ? "" : "s"}`
  },
  views: {
    async overview(c, o): Promise<ServiceData> {
      const site = await unifiSite(c, o)
      const [devices, clients] = await Promise.all([unifiAll(c, `/v1/sites/${site}/devices`), unifiAll(c, `/v1/sites/${site}/clients`)])
      const online = devices.list.filter((d) => d.state === "ONLINE").length
      const wireless = clients.list.filter((x) => x.type === "WIRELESS").length
      const wired = clients.list.filter((x) => x.type === "WIRED").length
      const updates = devices.list.filter((d) => d.firmwareUpdatable === true).length
      const problems = devices.list.filter((d) => d.state !== "ONLINE").map(deviceItem)
      return {
        stats: [
          { label: "Devices online", value: `${online} / ${devices.total}`, tone: online === devices.total ? "ok" : "down" },
          { label: "Clients", value: String(clients.total) },
          { label: "Wireless", value: String(wireless) },
          { label: "Wired", value: String(wired) },
          ...(updates ? [{ label: "Updates", value: String(updates), tone: "warn" as Tone }] : []),
        ],
        items: problems.slice(0, 10),
        empty: "All devices are online.",
      }
    },
    async devices(c, o): Promise<ServiceData> {
      const site = await unifiSite(c, o)
      const { list } = await unifiAll(c, `/v1/sites/${site}/devices`)
      const items = list.map(deviceItem).sort((a, b) => (a.tone === b.tone ? a.title.localeCompare(b.title) : a.tone === "ok" ? 1 : b.tone === "ok" ? -1 : 0))
      return {
        stats: [{ label: "Online", value: `${list.filter((d) => d.state === "ONLINE").length} / ${list.length}` }],
        items: items.slice(0, o.limit),
        more: Math.max(0, items.length - o.limit),
        empty: "No devices.",
      }
    },
    async ports(c, o): Promise<ServiceData> {
      const site = await unifiSite(c, o)
      const items = await poePorts(c, site)
      return { stats: [{ label: "PoE ports", value: String(items.length) }], items: items.slice(0, o.limit), more: Math.max(0, items.length - o.limit), empty: "No switch with PoE ports." }
    },
    async vouchers(c, o): Promise<ServiceData> {
      const site = await unifiSite(c, o)
      const { list } = await unifiAll(c, `/v1/sites/${site}/hotspot/vouchers`)
      const now = Date.now()
      const items: Item[] = list
        .filter((v) => v.expired !== true && UUID.test(str(v.id)))
        .map((v) => {
          const used = num(v.authorizedGuestCount) > 0 || !!iso(v.activatedAt)
          const minutes = num(v.timeLimitMinutes)
          const expires = iso(v.expiresAt)
          return {
            id: str(v.id),
            title: voucherCode(str(v.code, 20)),
            subtitle: str(v.name, 80) || undefined,
            tone: used ? "busy" : "ok",
            state: used ? "In use" : "Unused",
            meta: [minutes ? `${minutes >= 60 ? `${Math.round(minutes / 60)} h` : `${minutes} min`}` : "", num(v.authorizedGuestLimit) ? `${num(v.authorizedGuestCount)}/${num(v.authorizedGuestLimit)} guests` : "", expires && Date.parse(expires) > now ? `until ${expires.slice(0, 16).replace("T", " ")} UTC` : ""].filter(Boolean),
            actions: [VOUCHER_DELETE],
          } satisfies Item
        })
        .sort((a, b) => (a.state === b.state ? 0 : a.state === "Unused" ? -1 : 1))
      return { stats: [{ label: "Unused", value: String(items.filter((i) => i.state === "Unused").length) }], items: items.slice(0, o.limit), more: Math.max(0, items.length - o.limit), empty: "No vouchers. Create one with New voucher.", actions: [VOUCHER_CREATE] }
    },
    async clients(c, o): Promise<ServiceData> {
      const site = await unifiSite(c, o)
      const { list, total } = await unifiAll(c, `/v1/sites/${site}/clients`)
      const items: Item[] = list
        .map((x) => ({
          id: str(x.id, 40) || str(x.macAddress, 20),
          title: str(x.name, 120) || str(x.macAddress, 20) || "Unknown",
          subtitle: str(x.ipAddress, 45),
          tone: "ok" as Tone,
          state: x.type === "WIRELESS" ? "Wi-Fi" : x.type === "WIRED" ? "Wired" : cap(str(x.type, 20).toLowerCase()),
          meta: iso(x.connectedAt) ? [`connected ${formatDuration((Date.now() - Date.parse(iso(x.connectedAt)!)) / 1000)}`] : [],
        }))
        .sort((a, b) => a.title.localeCompare(b.title))
      return {
        stats: [{ label: "Clients", value: String(total) }],
        items: items.slice(0, o.limit),
        more: Math.max(0, total - Math.min(o.limit, items.length)),
        empty: "No clients connected.",
      }
    },
  },
  actions: {
    "power-cycle": {
      views: ["ports"],
      target: true,
      targetPattern: PORT_ID,
      async run(c, target, o) {
        const [deviceId, idxText] = target!.split(":")
        const site = await unifiSite(c, o)
        const ports = await poePorts(c, site, [deviceId])
        const p = ports.find((x) => x.id === target)
        if (!p) throw new ServiceError("That PoE port no longer exists.")
        const base = await unifiBase(c)
        const r = await request(c, `${base}/v1/sites/${site}/devices/${deviceId}/interfaces/ports/${Number(idxText)}/actions`, { method: "POST", headers: unifiHeaders(c), json: { action: "POWER_CYCLE" } })
        if (r.status === 403) throw new ServiceError("UniFi denied it: the API key's account needs admin rights to power-cycle ports.", 403)
        expectOk(r, "UniFi")
        return `Power-cycling ${p.title}.`
      },
    },
    "voucher-create": {
      views: ["vouchers"],
      target: false,
      value: { kind: "number", min: 1, max: 8760 },
      async run(c, _t, o, v) {
        const hours = Math.round(Number(v))
        const site = await unifiSite(c, o)
        const base = await unifiBase(c)
        const r = await request(c, `${base}/v1/sites/${site}/hotspot/vouchers`, { method: "POST", headers: unifiHeaders(c), json: { count: 1, name: "Specula", timeLimitMinutes: hours * 60, authorizedGuestLimit: 1 } })
        if (r.status === 403) throw new ServiceError("UniFi denied it: the API key's account needs rights to manage the hotspot.", 403)
        expectOk(r, "UniFi")
        let code = ""
        try {
          const body = obj(r.json())
          code = voucherCode(str(obj(arr(body.vouchers ?? body.data)[0]).code, 20))
        } catch {}
        return code ? `Voucher ${code}, valid for ${hours} h after it's first used.` : "Voucher created."
      },
    },
    "voucher-delete": {
      views: ["vouchers"],
      target: true,
      targetPattern: UUID,
      async run(c, target, o) {
        const site = await unifiSite(c, o)
        const base = await unifiBase(c)
        const r = await request(c, `${base}/v1/sites/${site}/hotspot/vouchers/${target}`, { method: "DELETE", headers: unifiHeaders(c) })
        if (r.status === 404) throw new ServiceError("That voucher no longer exists.")
        expectOk(r, "UniFi")
        return "Voucher deleted."
      },
    },
    restart: {
      views: ["overview", "devices"],
      target: true,
      targetPattern: UUID,
      async run(c, target, o) {
        const site = await unifiSite(c, o)
        const { list } = await unifiAll(c, `/v1/sites/${site}/devices`)
        const d = list.find((x) => x.id === target)
        if (!d) throw new ServiceError("That device no longer exists.")
        const base = await unifiBase(c)
        const r = await request(c, `${base}/v1/sites/${site}/devices/${target}/actions`, { method: "POST", headers: unifiHeaders(c), json: { action: "RESTART" } })
        if (r.status === 403) throw new ServiceError("UniFi denied it: the API key's account needs admin rights to restart devices.", 403)
        expectOk(r, "UniFi")
        return `Restarting ${str(d.name, 60) || "the device"}.`
      },
    },
  },
  forget: (c) => unifiPrefix.drop(c),
}

// --- Immich (API key) -------------------------------------------------------------------------------

const immichHeaders = (c: Connection) => ({ "x-api-key": c.apiKey.trim() })

const JOB = /^[a-zA-Z]{1,40}$/
const JOB_NAMES: Record<string, string> = {
  thumbnailGeneration: "Thumbnails",
  metadataExtraction: "Metadata",
  videoConversion: "Video transcoding",
  faceDetection: "Face detection",
  facialRecognition: "Facial recognition",
  smartSearch: "Smart search",
  duplicateDetection: "Duplicate detection",
  backgroundTask: "Background tasks",
  storageTemplateMigration: "Storage template",
  migration: "Migration",
  search: "Search",
  sidecar: "Sidecar files",
  library: "External libraries",
  notifications: "Notifications",
  backupDatabase: "Database backup",
  ocr: "Text recognition (OCR)",
}
const JOB_START: ActionRef = { id: "job-start", label: "Run for missing", icon: "play" }
const JOB_PAUSE: ActionRef = { id: "job-pause", label: "Pause", icon: "pause" }
const JOB_RESUME: ActionRef = { id: "job-resume", label: "Resume", icon: "play" }

const jobCommand = (command: "start" | "pause" | "resume", message: string): ActionDef => ({
  views: ["jobs"],
  target: true,
  targetPattern: JOB,
  async run(c, target) {
    const r = await request(c, `/api/jobs/${target}`, { method: "PUT", headers: immichHeaders(c), json: { command, force: false } })
    if (r.status === 400) throw new ServiceError("Immich can't do that with this job.", 400)
    if (r.status === 401 || r.status === 403) throw new ServiceError("Jobs need an admin's API key with job.create.", r.status)
    expectOk(r, "Immich")
    return message
  },
})

const immich: Adapter = {
  async test(c) {
    const me = obj(await getJson(c, "/api/users/me", { headers: immichHeaders(c) }, "Immich"))
    if (!str(me.email) && !str(me.id)) throw new ServiceError("That doesn't look like Immich.")
    const v = obj(await getJson(c, "/api/server/version", { headers: immichHeaders(c) }, "Immich").catch(() => ({})))
    const version = v.major !== undefined ? ` v${num(v.major)}.${num(v.minor)}.${num(v.patch)}` : ""
    return `Immich${version} (${str(me.name, 60) || str(me.email, 80)}${me.isAdmin ? ", admin" : ""})`
  },
  views: {
    async stats(c): Promise<ServiceData> {
      const r = await request(c, "/api/server/statistics", { headers: immichHeaders(c) })
      if (r.status === 403 || r.status === 401) throw new ServiceError("Server statistics need an admin's API key with the server.statistics permission.", r.status)
      const s = obj(expectOk(r, "Immich").json())
      const storage = obj(await getJson(c, "/api/server/storage", { headers: immichHeaders(c) }, "Immich").catch(() => ({})))
      const users = arr(s.usageByUser)
      const meters: Meter[] = []
      if (num(storage.diskSizeRaw) > 0) meters.push({ label: "Disk", percent: pct(num(storage.diskUseRaw), num(storage.diskSizeRaw)), detail: `${formatBytes(num(storage.diskUseRaw))} of ${formatBytes(num(storage.diskSizeRaw))}` })
      for (const u of users.slice(0, 12)) {
        const quota = num(u.quotaSizeInBytes)
        const used = num(u.usage)
        meters.push({ label: str(u.userName, 60) || "User", percent: quota > 0 ? pct(used, quota) : pct(used, num(s.usage)), detail: `${formatBytes(used)}${quota > 0 ? ` of ${formatBytes(quota)}` : ""} · ${num(u.photos)} photos, ${num(u.videos)} videos` })
      }
      return {
        stats: [
          { label: "Photos", value: num(s.photos).toLocaleString("en-US") },
          { label: "Videos", value: num(s.videos).toLocaleString("en-US") },
          { label: "Used", value: formatBytes(num(s.usage)) },
          { label: "Users", value: String(users.length) },
        ],
        meters,
      }
    },
    async jobs(c): Promise<ServiceData> {
      const r = await request(c, "/api/jobs", { headers: immichHeaders(c) })
      if (r.status === 401 || r.status === 403) throw new ServiceError("Jobs need an admin's API key with job.read and job.create.", r.status)
      const all = obj(expectOk(r, "Immich").json())
      const items: Item[] = Object.entries(all)
        .filter(([name]) => JOB.test(name))
        .slice(0, 30)
        .map(([name, v]) => {
          const j = obj(v)
          const n = obj(j.jobCounts)
          const q = obj(j.queueStatus)
          const waiting = num(n.waiting) + num(n.delayed)
          const active = num(n.active)
          const failed = num(n.failed)
          const paused = q.isPaused === true
          return {
            id: name,
            title: JOB_NAMES[name] ?? name.replace(/([A-Z])/g, " $1").replace(/^./, (x) => x.toUpperCase()),
            tone: paused ? "idle" : active ? "busy" : failed ? "warn" : "ok",
            state: paused ? "Paused" : active ? "Running" : "Idle",
            meta: [active ? `${active} active` : "", waiting ? `${waiting} waiting` : "", failed ? `${failed} failed` : ""].filter(Boolean),
            actions: paused ? [JOB_RESUME] : active || waiting ? [JOB_PAUSE] : [JOB_START],
          } satisfies Item
        })
      const busy = items.filter((i) => i.tone === "busy").length
      return { stats: [{ label: "Running", value: String(busy) }], items, empty: "No jobs." }
    },
    async album(c, o): Promise<ServiceData> {
      const albumId = param(o, "album")
      let assets: Record<string, unknown>[]
      let title = "Newest photos"
      if (albumId) {
        const r = await request(c, `/api/albums/${albumId}`, { headers: immichHeaders(c), maxBytes: 16 * 1024 * 1024 })
        if (r.status === 400 || r.status === 404) throw new ServiceError("No album with that ID, or the key can't see it.")
        if (r.status === 403) throw new ServiceError("The API key needs the album.read permission.", 403)
        const a = obj(expectOk(r, "Immich").json())
        title = str(a.albumName, 80) || "Album"
        assets = arr(a.assets)
        // Newer servers may leave the assets out of the album: ask the search instead.
        if (!assets.length && num(a.assetCount) > 0) assets = await immichSearch(c, { albumIds: [albumId] }, o.limit)
        assets = assets.filter((x) => x.type === "IMAGE" && !x.isTrashed).sort((x, y) => str(y.fileCreatedAt).localeCompare(str(x.fileCreatedAt)))
      } else assets = await immichSearch(c, {}, o.limit)
      const gallery: Picture[] = assets
        .filter((x) => UUID.test(str(x.id)))
        .slice(0, o.limit)
        .map((x) => {
          const exif = obj(x.exifInfo)
          const day = iso(x.localDateTime ?? x.fileCreatedAt)?.slice(0, 10) ?? ""
          return { id: str(x.id), caption: [str(exif.city, 60), day].filter(Boolean).join(" · ") }
        })
      return { stats: [{ label: title, value: `${assets.length} photo${assets.length === 1 ? "" : "s"}` }], gallery, empty: "No photos." }
    },
  },
  actions: {
    "job-start": jobCommand("start", "Job started for what's missing."),
    "job-pause": jobCommand("pause", "Job paused."),
    "job-resume": jobCommand("resume", "Job resumed."),
  },
}

async function immichSearch(c: Connection, filter: Record<string, unknown>, limit: number) {
  const r = await request(c, "/api/search/metadata", { method: "POST", headers: immichHeaders(c), json: { ...filter, type: "IMAGE", size: Math.min(limit, 50), order: "desc", withExif: true } })
  if (r.status === 403) throw new ServiceError("The API key needs the asset.read permission.", 403)
  return arr(obj(obj(expectOk(r, "Immich").json()).assets).items)
}

/** A preview of one picture, for /api/service/image. Only JPEG, WebP or PNG comes back. */
export async function immichPicture(c: Connection, id: string): Promise<{ type: string; body: Buffer }> {
  if (!UUID.test(id)) throw new ServiceError("Bad picture.")
  const r = await request(c, `/api/assets/${id}/thumbnail`, { headers: { ...immichHeaders(c), accept: "image/webp,image/jpeg,image/png" }, query: { size: "preview" }, maxBytes: 6 * 1024 * 1024 })
  expectOk(r, "Immich")
  const type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()
  if (!["image/jpeg", "image/webp", "image/png"].includes(type)) throw new ServiceError("Immich sent no picture.")
  return { type, body: r.body }
}

// --- Nextcloud (serverinfo app, admin app password) -----------------------------------------------

const ncGuard = loginGuard()

const nextcloud: Adapter = {
  async test(c) {
    const d = await ncInfo(c)
    return `Nextcloud ${str(obj(obj(d.nextcloud).system).version, 40)}`
  },
  views: {
    async server(c): Promise<ServiceData> {
      const d = await ncInfo(c)
      const sys = obj(obj(d.nextcloud).system)
      const storage = obj(obj(d.nextcloud).storage)
      const shares = obj(obj(d.nextcloud).shares)
      const active = obj(d.activeUsers)
      const apps = obj(sys.apps)
      const load = arr<number>(sys.cpuload).map((x) => num(x))
      const cores = num(sys.cpunum, 1) || 1
      const meters: Meter[] = []
      if (num(sys.mem_total) > 0) meters.push({ label: "Memory", percent: pct(num(sys.mem_total) - num(sys.mem_free), num(sys.mem_total)), detail: `${formatBytes((num(sys.mem_total) - num(sys.mem_free)) * 1024)} of ${formatBytes(num(sys.mem_total) * 1024)}` })
      if (load.length) meters.push({ label: "Load", percent: Math.min(100, (load[0] / cores) * 100), detail: `${load.map((x) => x.toFixed(2)).join(" / ")} on ${cores} cores` })
      if (num(sys.swap_total) > 0) meters.push({ label: "Swap", percent: pct(num(sys.swap_total) - num(sys.swap_free), num(sys.swap_total)), detail: `${formatBytes((num(sys.swap_total) - num(sys.swap_free)) * 1024)} of ${formatBytes(num(sys.swap_total) * 1024)}` })
      const updates = num(apps.num_updates_available)
      return {
        stats: [
          { label: "Version", value: str(sys.version, 30) },
          { label: "Active (24 h)", value: `${num(active.last24hours)} / ${num(storage.num_users)}` },
          { label: "Files", value: num(storage.num_files).toLocaleString("en-US") },
          { label: "Shares", value: String(num(shares.num_shares)) },
          { label: "Free space", value: formatBytes(num(sys.freespace)) },
          { label: "App updates", value: String(updates), tone: updates ? "warn" : "ok" },
        ],
        meters,
      }
    },
  },
}

async function ncInfo(c: Connection): Promise<Record<string, unknown>> {
  ncGuard.check(c)
  const r = await request(c, "/ocs/v2.php/apps/serverinfo/api/v1/info", {
    headers: { authorization: basicAuth(c.username, c.password), "ocs-apirequest": "true" },
    query: { format: "json", skipApps: "false", skipUpdate: "false" },
  })
  if (r.status === 401) {
    const msg = "Nextcloud refused the username or app password."
    ncGuard.fail(c, msg)
    throw new ServiceError(msg, 401)
  }
  if (r.status === 403) throw new ServiceError("Nextcloud denied access: the server info needs an admin account.", 403)
  if (r.status === 404) throw new ServiceError("No server info at this address: is the Server info app enabled?", 404)
  ncGuard.ok(c)
  const data = obj(obj(obj(expectOk(r, "Nextcloud").json()).ocs).data)
  if (!str(obj(obj(data.nextcloud).system).version)) throw new ServiceError("That doesn't look like Nextcloud's server info.")
  return data
}

export const HOME_ADAPTERS = { homeassistant, unifi, immich, nextcloud }
