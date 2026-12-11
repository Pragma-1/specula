import type { ActionRef, Item, Meter, ServiceData } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes, formatDuration } from "@/lib/utils"
import { ServiceError, arr, basicAuth, expectOk, iso, num, obj, pct, request, str } from "@/lib/server/integrations/http"
import { bearer, cap, getAny, getObj, header, listData, plural } from "@/lib/server/integrations/kit"
import { loginGuard, param, sessionStore, singleFlight, type Adapter } from "@/lib/server/integrations/types"

const today = () => new Date().toISOString().slice(0, 10)

// --- Synology DSM ------------------------------------------------------------------------------------

const synoSessions = sessionStore<string>()
const synoGuard = loginGuard()
const synoOnce = singleFlight<string>()
async function syno(c: Connection, api: string, version: number, method: string, extra: Record<string, string> = {}, retry = true): Promise<Record<string, unknown>> {
  let sid = synoSessions.get(c)
  if (!sid)
    sid = await synoOnce(c, async () => {
      synoGuard.check(c)
      // POST, so the password never sits in an address (and in a proxy's log).
      const r = obj(expectOk(await request(c, "/webapi/entry.cgi", { form: { api: "SYNO.API.Auth", version: "6", method: "login", account: c.username, passwd: c.password, session: "Specula", format: "sid" } }), "Synology").json())
      if (r.success !== true) {
        const code = num(obj(r.error).code)
        const msg = code === 403 || code === 406 ? "This account uses two-factor login: make a separate user for Specula without it." : "Synology refused the username or password."
        synoGuard.fail(c, msg)
        throw new ServiceError(msg, 401)
      }
      synoGuard.ok(c)
      const s = str(obj(r.data).sid, 200)
      synoSessions.set(c, s)
      return s
    })
  const r = obj(expectOk(await request(c, "/webapi/entry.cgi", { query: { api, version, method, _sid: sid, ...extra } }), "Synology").json())
  if (r.success !== true) {
    const code = num(obj(r.error).code)
    if ((code === 106 || code === 107 || code === 119) && retry) {
      synoSessions.drop(c)
      return syno(c, api, version, method, extra, false)
    }
    throw new ServiceError(code === 105 ? "This DSM user may not read that (make it an administrator)." : `Synology: error ${code}`)
  }
  return obj(r.data)
}
const synology: Adapter = {
  async test(c) {
    synoSessions.drop(c)
    const i = await syno(c, "SYNO.Core.System", 1, "info")
    return `Synology ${str(i.model, 40)} (DSM ${str(i.firmware_ver, 40)})`
  },
  views: {
    async overview(c): Promise<ServiceData> {
      const [info, util, storage] = await Promise.all([syno(c, "SYNO.Core.System", 1, "info"), syno(c, "SYNO.Core.System.Utilization", 1, "get"), syno(c, "SYNO.Storage.CGI.Storage", 1, "load_info").catch(() => ({}) as Record<string, unknown>)])
      const cpu = obj(util.cpu)
      const mem = obj(util.memory)
      const meters: Meter[] = [
        { label: "CPU", percent: num(cpu.user_load) + num(cpu.system_load) },
        { label: "Memory", percent: num(mem.real_usage), detail: num(mem.total_real) ? `${formatBytes(num(mem.total_real) * 1024)} total` : undefined },
      ]
      const items: Item[] = arr(storage.volumes).map((v) => {
        const size = obj(v.size)
        const total = num(size.total)
        const used = num(size.used)
        const ok = /normal/i.test(str(v.status))
        meters.push({ label: str(v.display_name ?? v.id, 40) || "Volume", percent: pct(used, total), detail: `${formatBytes(used)} of ${formatBytes(total)}` })
        return { id: str(v.id, 40), title: str(v.display_name ?? v.id, 40), tone: ok ? "ok" : "down", state: cap(str(v.status, 30)) || "Unknown" } satisfies Item
      })
      return {
        stats: [
          { label: "Model", value: str(info.model, 40) },
          ...(num(info.temperature) ? [{ label: "Temperature", value: `${num(info.temperature)} °C`, tone: info.temperature_warn === true ? ("warn" as const) : undefined }] : []),
          { label: "Up", value: str(info.up_time, 30) },
        ],
        meters,
        items: items.filter((i) => i.tone !== "ok"),
        empty: "All volumes are healthy.",
      }
    },
  },
  async forget(c) {
    const sid = synoSessions.get(c)
    synoSessions.drop(c)
    if (sid) await request(c, "/webapi/entry.cgi", { query: { api: "SYNO.API.Auth", version: 6, method: "logout", session: "Specula", _sid: sid } }).catch(() => {})
  },
}

// --- Unraid (GraphQL API, 7.2+) ---------------------------------------------------------------------------

const unraidKey = header("x-api-key")
async function unraidQuery(c: Connection, query: string) {
  const r = await request(c, "/graphql", { headers: unraidKey(c), json: { query } })
  if (r.status === 401 || r.status === 403) throw new ServiceError("Unraid refused the API key.", r.status)
  if (r.status === 404) throw new ServiceError("No Unraid API at this address (Unraid 7.2, or the Unraid Connect plugin).", 404)
  const body = obj(expectOk(r, "Unraid").json())
  if (arr(body.errors).length) throw new ServiceError(`Unraid: ${str(arr(body.errors)[0].message, 200)}`)
  return obj(body.data)
}
const unraid: Adapter = {
  async test(c) {
    const d = await unraidQuery(c, "{ info { os { hostname } } }")
    return `Unraid (${str(obj(obj(d.info).os).hostname, 60)})`
  },
  views: {
    async overview(c): Promise<ServiceData> {
      const d = await unraidQuery(c, "{ array { state capacity { kilobytes { free used total } } disks { name status temp } parities { name status temp } } info { os { uptime } } }")
      const a = obj(d.array)
      const kb = obj(obj(a.capacity).kilobytes)
      const total = num(kb.total) * 1024
      const used = num(kb.used) * 1024
      const disks = [...arr(a.parities), ...arr(a.disks)]
      const items: Item[] = disks.map((x, i) => {
        const ok = /DISK_OK/i.test(str(x.status))
        return { id: str(x.name, 40) || String(i), title: str(x.name, 40), tone: ok ? "ok" : "down", state: ok ? "OK" : cap(str(x.status, 30).replace(/^DISK_/, "").toLowerCase().replace(/_/g, " ")), meta: [num(x.temp) ? `${num(x.temp)} °C` : ""].filter(Boolean) } satisfies Item
      })
      const up = str(obj(obj(d.info).os).uptime, 40)
      return {
        stats: [{ label: "Array", value: cap(str(a.state, 30).toLowerCase()), tone: /STARTED/i.test(str(a.state)) ? "ok" : "warn" }, ...(up ? [{ label: "Booted", value: up.slice(0, 16).replace("T", " ") }] : [])],
        meters: total ? [{ label: "Array", percent: pct(used, total), detail: `${formatBytes(used)} of ${formatBytes(total)}` }] : [],
        items: items.filter((i) => i.tone !== "ok"),
        empty: "All disks are OK.",
      }
    },
  },
}

// --- openmediavault (RPC) ----------------------------------------------------------------------------------

const omvCookies = sessionStore<string>()
const omvGuard = loginGuard()
async function omv(c: Connection, service: string, method: string, params: unknown = null, retry = true): Promise<unknown> {
  let cookie = omvCookies.get(c)
  if (!cookie) {
    omvGuard.check(c)
    const r = await request(c, "/rpc.php", { json: { service: "Session", method: "login", params: { username: c.username, password: c.password } } })
    const body = obj((() => { try { return r.json() } catch { return {} } })())
    if (body.error || obj(body.response).authenticated === false) {
      omvGuard.fail(c, "openmediavault refused the username or password.")
      throw new ServiceError("openmediavault refused the username or password.", 401)
    }
    expectOk(r, "openmediavault")
    omvGuard.ok(c)
    cookie = (r.headers.getSetCookie?.() ?? [r.headers.get("set-cookie") ?? ""]).map((x) => x.split(";")[0]).filter(Boolean).join("; ")
    omvCookies.set(c, cookie)
  }
  const r = await request(c, "/rpc.php", { headers: { cookie }, json: { service, method, params } })
  const body = obj(expectOk(r, "openmediavault").json())
  if (body.error) {
    if (retry && /session|authenticat/i.test(str(obj(body.error).message))) {
      omvCookies.drop(c)
      return omv(c, service, method, params, false)
    }
    throw new ServiceError(`openmediavault: ${str(obj(body.error).message, 160)}`)
  }
  return body.response
}
const openmediavault: Adapter = {
  async test(c) {
    omvCookies.drop(c)
    const i = obj(await omv(c, "System", "getInformation"))
    return `openmediavault ${str(i.version, 40)}`
  },
  views: {
    async overview(c): Promise<ServiceData> {
      const [info, fs] = await Promise.all([omv(c, "System", "getInformation"), omv(c, "FileSystemMgmt", "enumerateMountedFilesystems", { includeroot: true }).catch(() => [])])
      const i = obj(info)
      const meters: Meter[] = [{ label: "CPU", percent: num(i.cpuUtilization) }, { label: "Memory", percent: pct(num(i.memUsed), num(i.memTotal)), detail: `${formatBytes(num(i.memUsed))} of ${formatBytes(num(i.memTotal))}` }]
      for (const f of arr(fs).slice(0, 10)) meters.push({ label: str(f.mountpoint ?? f.devicefile, 60), percent: num(f.percentage), detail: `${formatBytes(num(f.size) - num(f.available))} of ${formatBytes(num(f.size))}` })
      const updates = num(i.availablePkgUpdates)
      return {
        stats: [{ label: "Version", value: str(i.version, 30) }, { label: "Up", value: formatDuration(num(i.uptime)) }, { label: "Updates", value: String(updates), tone: updates ? "warn" : "ok" }],
        meters,
      }
    },
  },
  forget: (c) => omvCookies.drop(c),
}

// --- Kubernetes -----------------------------------------------------------------------------------------

const kubernetes: Adapter = {
  async test(c) {
    const v = await getObj(c, "/version", { headers: bearer(c) }, "Kubernetes")
    await getObj(c, "/api/v1/nodes", { headers: bearer(c), query: { limit: 1 } }, "Kubernetes")
    return `Kubernetes ${str(v.gitVersion, 40)}`
  },
  views: {
    async nodes(c, o) {
      const n = await getObj(c, "/api/v1/nodes", { headers: bearer(c) }, "Kubernetes")
      const items: Item[] = arr(n.items).map((x) => {
        const ready = arr(obj(x.status).conditions).find((k) => k.type === "Ready")
        const ok = ready?.status === "True"
        const info = obj(obj(x.status).nodeInfo)
        return { id: str(obj(x.metadata).uid, 64), title: str(obj(x.metadata).name, 120), subtitle: str(info.kubeletVersion, 40) || undefined, tone: ok ? "ok" : "down", state: ok ? "Ready" : "Not ready", meta: [str(info.osImage, 60)].filter(Boolean) } satisfies Item
      })
      const bad = items.filter((i) => i.tone === "down").length
      return listData(items, o, [{ label: "Ready", value: `${items.length - bad} / ${items.length}`, tone: bad ? "down" : "ok" }], "No nodes.", true)
    },
    async pods(c, o) {
      const ns = param(o, "namespace")
      const p = await getObj(c, ns ? `/api/v1/namespaces/${ns}/pods` : "/api/v1/pods", { headers: bearer(c) }, "Kubernetes")
      const all = arr(p.items)
      const bad = all.filter((x) => !["Running", "Succeeded"].includes(str(obj(x.status).phase)) || arr(obj(x.status).containerStatuses).some((s) => s.ready === false && str(obj(x.status).phase) === "Running"))
      const items: Item[] = bad.map((x) => {
        const st = obj(x.status)
        const waiting = arr(st.containerStatuses).map((s) => str(obj(obj(s.state).waiting).reason, 40)).find(Boolean)
        return { id: str(obj(x.metadata).uid, 64), title: str(obj(x.metadata).name, 160), subtitle: str(obj(x.metadata).namespace, 60), tone: str(st.phase) === "Pending" ? "busy" : "down", state: waiting || str(st.phase, 30) || "Unknown", meta: [`${arr(st.containerStatuses).reduce((n, s) => n + num(s.restartCount), 0)} restarts`] } satisfies Item
      })
      return listData(items, o, [{ label: "Pods", value: String(all.length) }, { label: "Not running", value: String(items.length), tone: items.length ? "down" : "ok" }], "All pods are running.", true)
    },
  },
}

// --- Coolify --------------------------------------------------------------------------------------------

const COOLIFY_ID = /^[a-z0-9]{8,40}$/
const coolifyActions: Record<string, ActionRef> = {
  start: { id: "start", label: "Start", icon: "play", confirm: "Start?" },
  stop: { id: "stop", label: "Stop", icon: "stop", confirm: "Stop?" },
  restart: { id: "restart", label: "Restart", icon: "rotate", confirm: "Restart?" },
}
const coolify: Adapter = {
  async test(c) {
    const v = await request(c, "/api/v1/version", { headers: bearer(c) })
    if (v.status === 401) throw new ServiceError("Coolify refused the API token.", 401)
    return `Coolify ${expectOk(v, "Coolify").text().replace(/"/g, "").slice(0, 30)}`
  },
  views: {
    async applications(c, o) {
      const list = arr(await getAny(c, "/api/v1/applications", { headers: bearer(c) }, "Coolify"))
      const items: Item[] = list.map((a) => {
        const [state, health] = str(a.status, 60).split(":")
        const running = state === "running"
        return {
          id: str(a.uuid, 40),
          title: str(a.name, 120),
          subtitle: str(a.fqdn, 200).split(",")[0] || undefined,
          tone: running ? (health === "unhealthy" ? "warn" : "ok") : /exited|stopped/.test(state) ? "idle" : /restarting|starting/.test(state) ? "busy" : "down",
          state: cap(state || "unknown") + (health && health !== "unknown" ? ` (${health})` : ""),
          actions: COOLIFY_ID.test(str(a.uuid)) ? (running ? [coolifyActions.restart, coolifyActions.stop] : [coolifyActions.start]) : undefined,
        } satisfies Item
      })
      return listData(items, o, [{ label: "Running", value: `${items.filter((i) => i.state?.startsWith("Running")).length} / ${items.length}` }], "No applications.", true)
    },
  },
  actions: Object.fromEntries(
    (["start", "stop", "restart"] as const).map((a) => [
      a,
      {
        views: ["applications"],
        target: true,
        targetPattern: COOLIFY_ID,
        async run(c: Connection, t: string | undefined) {
          const r = await request(c, `/api/v1/applications/${t}/${a}`, { method: "POST", headers: bearer(c), timeoutMs: 30_000 })
          if (r.status === 403) throw new ServiceError("Coolify refused: the token needs the deploy permission.", 403)
          if (r.status === 404) throw new ServiceError("That application no longer exists.")
          expectOk(r, "Coolify")
          return a === "start" ? "Starting (a deployment was queued)." : a === "stop" ? "Stopping." : "Restarting."
        },
      },
    ]),
  ),
}

// --- Gotify -----------------------------------------------------------------------------------------------

const GOTIFY_SEND: ActionRef = { id: "send", label: "Send a message", icon: "send", input: { kind: "text", label: "Message", max: 1000, placeholder: "Backup finished" } }
const gotify: Adapter = {
  async test(c) {
    const r = await getObj(c, "/message", { headers: { "x-gotify-key": c.apiKey.trim() }, query: { limit: 1 } }, "Gotify")
    if (!Array.isArray(r.messages)) throw new ServiceError("That doesn't look like Gotify.")
    return "Gotify"
  },
  views: {
    async messages(c, o) {
      const h = { "x-gotify-key": c.apiKey.trim() }
      const [m, apps] = await Promise.all([getObj(c, "/message", { headers: h, query: { limit: Math.min(50, o.limit) } }, "Gotify"), getAny(c, "/application", { headers: h }, "Gotify").catch(() => [])])
      const names = new Map(arr(apps).map((a) => [num(a.id), str(a.name, 60)]))
      const items: Item[] = arr(m.messages).map((x) => ({ id: String(num(x.id)), title: str(x.title, 160) || str(x.message, 160), subtitle: str(x.title) ? str(x.message, 300) : undefined, tone: num(x.priority) >= 8 ? "down" : num(x.priority) >= 4 ? "warn" : "idle", state: names.get(num(x.appid)) || "Message", when: iso(x.date) }))
      return { ...listData(items, o, [], "No messages."), actions: c.password ? [GOTIFY_SEND] : undefined }
    },
  },
  actions: {
    send: {
      views: ["messages"],
      target: false,
      value: { kind: "text", max: 1000 },
      async run(c, _t, _o, v) {
        if (!c.password) throw new ServiceError("Add an app token to the connection to send messages.")
        const r = await request(c, "/message", { headers: { "x-gotify-key": c.password.trim() }, json: { title: "Specula", message: String(v), priority: 5 } })
        if (r.status === 401 || r.status === 403) throw new ServiceError("Gotify refused the app token.", r.status)
        expectOk(r, "Gotify")
        return "Message sent."
      },
    },
  },
}

// --- ntfy -------------------------------------------------------------------------------------------------

const ntfyAuth = (c: Connection): Record<string, string> => (c.apiKey.trim() ? { authorization: `Bearer ${c.apiKey.trim()}` } : c.username || c.password ? { authorization: basicAuth(c.username, c.password) } : {})
const NTFY_SEND: ActionRef = { id: "send", label: "Send a message", icon: "send", input: { kind: "text", label: "Message", max: 1000, placeholder: "Backup finished" } }
const ntfy: Adapter = {
  async test(c) {
    const r = await request(c, "/v1/health", { headers: ntfyAuth(c) })
    if (r.status === 404) throw new ServiceError("That doesn't look like ntfy.")
    if (obj(expectOk(r, "ntfy").json()).healthy !== true) throw new ServiceError("ntfy says it isn't healthy.")
    return "ntfy"
  },
  views: {
    async messages(c, o) {
      const topic = param(o, "topic")
      const r = await request(c, `/${topic}/json`, { headers: ntfyAuth(c), query: { poll: 1, since: "24h" }, maxBytes: 2 * 1024 * 1024 })
      if (r.status === 401 || r.status === 403) throw new ServiceError("ntfy refused: the topic needs a login or access token.", r.status)
      const lines = expectOk(r, "ntfy").text().split("\n").filter(Boolean).slice(-200)
      const items: Item[] = lines
        .map((l) => {
          try {
            return obj(JSON.parse(l))
          } catch {
            return {}
          }
        })
        .filter((m) => m.event === "message")
        .reverse()
        .map((m) => ({ id: str(m.id, 40), title: str(m.title, 160) || str(m.message, 160), subtitle: str(m.title) ? str(m.message, 300) : undefined, tone: num(m.priority) >= 4 ? "warn" : "idle", state: arr<string>(m.tags).slice(0, 2).join(", ") || "Message", when: num(m.time) ? new Date(num(m.time) * 1000).toISOString() : undefined }))
      return { ...listData(items, o, [], "No messages in the last 24 hours."), actions: [NTFY_SEND] }
    },
  },
  actions: {
    send: {
      views: ["messages"],
      target: false,
      value: { kind: "text", max: 1000 },
      async run(c, _t, o, v) {
        const r = await request(c, "/", { headers: ntfyAuth(c), json: { topic: param(o, "topic"), message: String(v), title: "Specula" } })
        if (r.status === 401 || r.status === 403) throw new ServiceError("ntfy refused: you may not publish to this topic.", r.status)
        expectOk(r, "ntfy")
        return "Message sent."
      },
    },
  },
}

// --- Paperless-ngx ----------------------------------------------------------------------------------------

const plKey = (c: Connection) => ({ authorization: `Token ${c.apiKey.trim()}`, accept: "application/json; version=5" })
const paperless: Adapter = {
  async test(c) {
    await getObj(c, "/api/statistics/", { headers: plKey(c) }, "Paperless-ngx")
    return "Paperless-ngx"
  },
  views: {
    async documents(c, o) {
      const [s, docs] = await Promise.all([getObj(c, "/api/statistics/", { headers: plKey(c) }, "Paperless-ngx"), getObj(c, "/api/documents/", { headers: plKey(c), query: { ordering: "-added", page_size: Math.min(50, o.limit), fields: "id,title,added,created" } }, "Paperless-ngx")])
      const items: Item[] = arr(docs.results).map((d) => ({ id: String(num(d.id)), title: str(d.title, 200), tone: "idle", state: "Added", when: iso(d.added) }))
      return listData(items, o, [
        { label: "Documents", value: num(s.documents_total).toLocaleString("en-US") },
        { label: "In the inbox", value: String(num(s.documents_inbox)), tone: num(s.documents_inbox) ? "warn" : "ok" },
      ], "No documents yet.")
    },
  },
}

// --- Mealie -----------------------------------------------------------------------------------------------

const mealie: Adapter = {
  async test(c) {
    const a = await getObj(c, "/api/app/about", { headers: bearer(c) }, "Mealie")
    await getObj(c, "/api/users/self", { headers: bearer(c) }, "Mealie")
    return `Mealie ${str(a.version, 30)}`
  },
  views: {
    async today(c): Promise<ServiceData> {
      const list = arr(await getAny(c, "/api/households/mealplans/today", { headers: bearer(c) }, "Mealie"))
      const items: Item[] = list.map((m, i) => ({ id: String(num(m.id) || i), title: str(obj(m.recipe).name, 160) || str(m.title, 160) || "(no title)", subtitle: str(m.text, 200) || undefined, tone: "idle", state: cap(str(m.entryType, 20)) }))
      return { items, empty: "Nothing planned for today." }
    },
    async stats(c): Promise<ServiceData> {
      const s = await getObj(c, "/api/households/statistics", { headers: bearer(c) }, "Mealie")
      return { stats: [{ label: "Recipes", value: String(num(s.totalRecipes)) }, { label: "Categories", value: String(num(s.totalCategories)) }, { label: "Tags", value: String(num(s.totalTags)) }, { label: "Tools", value: String(num(s.totalTools)) }, { label: "Users", value: String(num(s.totalUsers)) }] }
    },
  },
}

// --- Tandoor ----------------------------------------------------------------------------------------------

const tandoor: Adapter = {
  async test(c) {
    const r = await getObj(c, "/api/recipe/", { headers: bearer(c), query: { page_size: 1 } }, "Tandoor")
    return `Tandoor, ${plural(num(r.count), "recipe")}`
  },
  views: {
    async today(c): Promise<ServiceData> {
      const r = await getAny(c, "/api/meal-plan/", { headers: bearer(c), query: { from_date: today(), to_date: today() } }, "Tandoor")
      const list = Array.isArray(r) ? r : arr(obj(r).results)
      const items: Item[] = list.map((m, i) => ({ id: String(num(m.id) || i), title: str(obj(m.recipe).name, 160) || str(m.title, 160) || "(no title)", subtitle: str(m.note, 200) || undefined, tone: "idle", state: str(obj(m.meal_type).name, 40) || "Meal" }))
      return { items, empty: "Nothing planned for today." }
    },
  },
}

// --- Karakeep ---------------------------------------------------------------------------------------------

const karakeep: Adapter = {
  async test(c) {
    const s = await getObj(c, "/api/v1/users/me/stats", { headers: bearer(c) }, "Karakeep")
    return `Karakeep, ${plural(num(s.numBookmarks), "bookmark")}`
  },
  views: {
    async bookmarks(c, o) {
      const [s, b] = await Promise.all([getObj(c, "/api/v1/users/me/stats", { headers: bearer(c) }, "Karakeep"), getObj(c, "/api/v1/bookmarks", { headers: bearer(c), query: { limit: Math.min(50, o.limit) } }, "Karakeep")])
      const items: Item[] = arr(b.bookmarks).map((x) => {
        const content = obj(x.content)
        return { id: str(x.id, 64), title: str(x.title, 200) || str(content.title, 200) || str(content.url, 200) || "(untitled)", subtitle: str(content.url, 200).replace(/^https?:\/\//, "") || undefined, tone: x.favourited === true ? "ok" : "idle", state: x.favourited === true ? "Favourite" : cap(str(content.type, 20)) || "Bookmark", when: iso(x.createdAt) }
      })
      return listData(items, o, [{ label: "Bookmarks", value: String(num(s.numBookmarks)) }, { label: "Favourites", value: String(num(s.numFavorites)) }, { label: "Lists", value: String(num(s.numLists)) }], "No bookmarks.")
    },
  },
}

// --- Linkwarden -------------------------------------------------------------------------------------------

const linkwarden: Adapter = {
  async test(c) {
    await getObj(c, "/api/v1/collections", { headers: bearer(c) }, "Linkwarden")
    return "Linkwarden"
  },
  views: {
    async links(c, o) {
      const [cols, links] = await Promise.all([getObj(c, "/api/v1/collections", { headers: bearer(c) }, "Linkwarden"), getObj(c, "/api/v1/links", { headers: bearer(c), query: { sort: 0 } }, "Linkwarden")])
      const items: Item[] = arr(links.response).map((l) => ({ id: String(num(l.id)), title: str(l.name, 200) || str(l.url, 200), subtitle: str(l.url, 200).replace(/^https?:\/\//, "") || undefined, tone: "idle", state: str(obj(l.collection).name, 60) || "Link", when: iso(l.createdAt) }))
      return listData(items, o, [{ label: "Collections", value: String(arr(cols.response).length) }], "No links.")
    },
  },
}

// --- Miniflux ---------------------------------------------------------------------------------------------

const mfKey = header("x-auth-token")
const MF_READ: ActionRef = { id: "read", label: "Mark as read", icon: "check" }
const miniflux: Adapter = {
  async test(c) {
    const me = await getObj(c, "/v1/me", { headers: mfKey(c) }, "Miniflux")
    return `Miniflux (${str(me.username, 60)})`
  },
  views: {
    async unread(c, o) {
      const e = await getObj(c, "/v1/entries", { headers: mfKey(c), query: { status: "unread", order: "published_at", direction: "desc", limit: Math.min(50, o.limit) } }, "Miniflux")
      const items: Item[] = arr(e.entries).map((x) => ({ id: String(num(x.id)), title: str(x.title, 200), subtitle: str(obj(x.feed).title, 120) || undefined, tone: x.starred === true ? "ok" : "idle", state: x.starred === true ? "Starred" : "Unread", when: iso(x.published_at), actions: [MF_READ] }))
      return { ...listData(items, o, [{ label: "Unread", value: String(num(e.total)) }], "All read."), more: Math.max(0, num(e.total) - items.length) }
    },
  },
  actions: {
    read: {
      views: ["unread"],
      target: true,
      targetPattern: /^\d{1,12}$/,
      async run(c, t) {
        const r = await request(c, "/v1/entries", { method: "PUT", headers: mfKey(c), json: { entry_ids: [Number(t)], status: "read" } })
        expectOk(r, "Miniflux")
        return "Marked as read."
      },
    },
  },
}

// --- Trilium (ETAPI) --------------------------------------------------------------------------------------

const triliumKey = (c: Connection) => ({ authorization: c.apiKey.trim() })
const trilium: Adapter = {
  async test(c) {
    const a = await getObj(c, "/etapi/app-info", { headers: triliumKey(c) }, "Trilium")
    return `Trilium ${str(a.appVersion, 30)}`
  },
  views: {
    async recent(c, o) {
      const r = await getObj(c, "/etapi/notes", { headers: triliumKey(c), query: { search: "note.dateModified >= TODAY-30", orderBy: "dateModified", orderDirection: "desc", limit: Math.min(50, o.limit) } }, "Trilium")
      const items: Item[] = arr(r.results).map((n) => ({ id: str(n.noteId, 40), title: str(n.title, 200), tone: "idle", state: cap(str(n.type, 20)) || "Note", when: iso(str(n.utcDateModified, 40).replace(" ", "T")) }))
      return listData(items, o, [], "No notes changed in the last 30 days.")
    },
  },
}

// --- Homebox ----------------------------------------------------------------------------------------------

const homeboxTokens = sessionStore<string>()
const homeboxGuard = loginGuard()
async function homeboxGet(c: Connection, path: string, retry = true): Promise<Record<string, unknown>> {
  let token = homeboxTokens.get(c)
  if (!token) {
    homeboxGuard.check(c)
    const r = await request(c, "/api/v1/users/login", { form: { username: c.username, password: c.password } })
    if (r.status === 401 || r.status === 400 || r.status === 500) {
      homeboxGuard.fail(c, "Homebox refused the email or password.")
      throw new ServiceError("Homebox refused the email or password.", 401)
    }
    token = str(obj(expectOk(r, "Homebox").json()).token, 4000).replace(/^Bearer /, "")
    if (!token) throw new ServiceError("Homebox sent no token.")
    homeboxGuard.ok(c)
    homeboxTokens.set(c, token)
  }
  const r = await request(c, path, { headers: { authorization: `Bearer ${token}` } })
  if (r.status === 401 && retry) {
    homeboxTokens.drop(c)
    return homeboxGet(c, path, false)
  }
  return obj(expectOk(r, "Homebox").json())
}
const homebox: Adapter = {
  async test(c) {
    homeboxTokens.drop(c)
    await homeboxGet(c, "/api/v1/groups/statistics")
    return "Homebox"
  },
  views: {
    async stats(c): Promise<ServiceData> {
      const s = await homeboxGet(c, "/api/v1/groups/statistics")
      return { stats: [{ label: "Items", value: String(num(s.totalItems)) }, { label: "Locations", value: String(num(s.totalLocations)) }, { label: "Labels", value: String(num(s.totalLabels)) }, ...(num(s.totalItemPrice) ? [{ label: "Value", value: num(s.totalItemPrice).toLocaleString("en-US", { maximumFractionDigits: 0 }) }] : [])] }
    },
  },
  forget: (c) => homeboxTokens.drop(c),
}

// --- Spoolman ---------------------------------------------------------------------------------------------

const spoolman: Adapter = {
  async test(c) {
    const i = await getObj(c, "/api/v1/info", {}, "Spoolman")
    return `Spoolman ${str(i.version, 30)}`
  },
  views: {
    async spools(c, o) {
      const list = arr(await getAny(c, "/api/v1/spool", { query: { allow_archived: "false" } }, "Spoolman"))
      const items: Item[] = list.map((s) => {
        const f = obj(s.filament)
        const left = num(s.remaining_weight)
        const initial = num(s.initial_weight ?? f.weight)
        const p = initial > 0 ? (left / initial) * 100 : 0
        return { id: String(num(s.id)), title: [str(obj(f.vendor).name, 40), str(f.name, 60)].filter(Boolean).join(" ") || `Spool ${num(s.id)}`, subtitle: [str(f.material, 20), str(s.location, 40)].filter(Boolean).join(" · ") || undefined, tone: p < 15 ? "warn" : "ok", state: `${Math.round(left)} g left`, progress: Math.max(0, Math.min(100, p)) } satisfies Item
      })
      items.sort((a, b) => (a.progress ?? 0) - (b.progress ?? 0))
      return listData(items, o, [{ label: "Spools", value: String(items.length) }, { label: "Running low", value: String(items.filter((i) => i.tone === "warn").length) }], "No spools.")
    },
  },
}

// --- llama.cpp server -------------------------------------------------------------------------------------

const llamaKey = (c: Connection): Record<string, string> => (c.apiKey.trim() ? bearer(c) : {})
const llamacpp: Adapter = {
  async test(c) {
    const h = await getObj(c, "/health", { headers: llamaKey(c) }, "llama.cpp")
    if (h.status !== "ok" && h.status !== "loading model") throw new ServiceError("That doesn't look like llama-server.")
    return "llama.cpp server"
  },
  views: {
    async status(c): Promise<ServiceData> {
      const [h, props, slots] = await Promise.all([getObj(c, "/health", { headers: llamaKey(c) }, "llama.cpp"), getObj(c, "/props", { headers: llamaKey(c) }, "llama.cpp").catch(() => ({}) as Record<string, unknown>), getAny(c, "/slots", { headers: llamaKey(c) }, "llama.cpp").catch(() => null)])
      const model = str(props.model_path, 300).split(/[\\/]/).pop() || ""
      const busy = Array.isArray(slots) ? slots.filter((s) => obj(s).is_processing === true).length : null
      return {
        stats: [
          { label: "Status", value: h.status === "ok" ? "Ready" : cap(str(h.status, 30)), tone: h.status === "ok" ? "ok" : "busy" },
          ...(model ? [{ label: "Model", value: model.slice(0, 60) }] : []),
          ...(busy !== null ? [{ label: "Slots busy", value: `${busy} / ${(slots as unknown[]).length}` }] : num(props.total_slots) ? [{ label: "Slots", value: String(num(props.total_slots)) }] : []),
          ...(num(obj(props.default_generation_settings).n_ctx) ? [{ label: "Context", value: num(obj(props.default_generation_settings).n_ctx).toLocaleString("en-US") }] : []),
        ],
      }
    },
  },
}

export const TAIL_APP_ADAPTERS = { synology, unraid, openmediavault, kubernetes, coolify, gotify, ntfy, paperless, mealie, tandoor, karakeep, linkwarden, miniflux, trilium, homebox, spoolman, llamacpp }
