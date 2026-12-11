import type { ActionRef, Item, Meter, ServiceData, Stat } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes } from "@/lib/utils"
import { ServiceError, arr, expectOk, iso, num, obj, pct, request, str } from "@/lib/server/integrations/http"
import { bearer, cap, getAny, getObj, header, listData, plural } from "@/lib/server/integrations/kit"
import { loginGuard, param, sessionStore, type ActionDef, type Adapter, type ViewOptions } from "@/lib/server/integrations/types"

const START: ActionRef = { id: "start", label: "Start", icon: "play", confirm: "Start?" }
const STOP: ActionRef = { id: "stop", label: "Stop", icon: "stop", confirm: "Stop?" }
const RESTART: ActionRef = { id: "restart", label: "Restart", icon: "rotate", confirm: "Restart?" }
const REDEPLOY: ActionRef = { id: "redeploy", label: "Redeploy", icon: "download", confirm: "Redeploy?" }

// --- Portainer --------------------------------------------------------------------------------------

const ptKey = header("x-api-key")
const endpointOf = (o: ViewOptions) => Number(param(o, "endpoint") || "1")
const portainer: Adapter = {
  async test(c) {
    const s = await getObj(c, "/api/system/status", { headers: ptKey(c) }, "Portainer")
    await getAny(c, "/api/endpoints", { headers: ptKey(c), query: { limit: 1 } }, "Portainer")
    return `Portainer ${str(s.Version, 30)}`
  },
  views: {
    async stacks(c, o) {
      const ep = endpointOf(o)
      const list = arr(await getAny(c, "/api/stacks", { headers: ptKey(c), query: { filters: JSON.stringify({ EndpointID: ep }) } }, "Portainer"))
      const items: Item[] = list.map((s) => {
        const active = num(s.Status) === 1
        return { id: String(num(s.Id)), title: str(s.Name, 120), subtitle: num(s.Type) === 2 ? "Compose" : num(s.Type) === 1 ? "Swarm" : undefined, tone: active ? "ok" : "idle", state: active ? "Running" : "Stopped", actions: [active ? STOP : START] } satisfies Item
      })
      return listData(items, o, [{ label: "Running", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}` }], "No stacks in this environment.")
    },
  },
  actions: Object.fromEntries(
    (["start", "stop"] as const).map((a) => [
      a,
      {
        views: ["stacks"],
        target: true,
        targetPattern: /^\d{1,9}$/,
        async run(c: Connection, t: string | undefined, o: ViewOptions) {
          const r = await request(c, `/api/stacks/${t}/${a}`, { method: "POST", headers: ptKey(c), query: { endpointId: endpointOf(o) }, timeoutMs: 60_000 })
          if (r.status === 403) throw new ServiceError("Portainer refused: this needs an admin's (or the stack owner's) token.", 403)
          if (r.status === 404) throw new ServiceError("That stack no longer exists.")
          expectOk(r, "Portainer")
          return a === "start" ? "Stack started." : "Stack stopped."
        },
      } satisfies ActionDef,
    ]),
  ),
}

// --- Arcane -----------------------------------------------------------------------------------------

const arcKey = header("x-api-key")
const envOf = (o: ViewOptions) => param(o, "env") || "0"
/** Arcane answers { success, data } (lists sometimes with pagination). */
const arcList = (body: unknown) => arr(Array.isArray(body) ? body : obj(body).data)
const ARC_ID = /^[\w.-]{1,128}$/
const arcane: Adapter = {
  async test(c) {
    const v = await getObj(c, "/api/version", { headers: arcKey(c) }, "Arcane")
    await getAny(c, "/api/environments/0/projects/counts", { headers: arcKey(c) }, "Arcane")
    return `Arcane ${str(v.currentVersion ?? v.version ?? obj(v.data).currentVersion, 30)}`.trim()
  },
  views: {
    async projects(c, o) {
      const list = arcList(await getAny(c, `/api/environments/${envOf(o)}/projects`, { headers: arcKey(c), query: { limit: 100 } }, "Arcane"))
      const items: Item[] = list.map((p) => {
        const st = str(p.status, 40).toLowerCase()
        const running = st === "running"
        const partial = /partial/.test(st)
        return { id: str(p.id, 128) || str(p.name, 128), title: str(p.name, 120), subtitle: num(p.serviceCount) ? `${num(p.runningCount)}/${num(p.serviceCount)} services` : undefined, tone: running ? "ok" : partial ? "warn" : "idle", state: cap(st.replace(/_/g, " ")) || "Unknown", actions: running || partial ? [REDEPLOY, RESTART, STOP] : [START] } satisfies Item
      })
      return listData(items, o, [{ label: "Running", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}` }], "No projects.", true)
    },
    async containers(c, o) {
      const list = arcList(await getAny(c, `/api/environments/${envOf(o)}/containers`, { headers: arcKey(c), query: { limit: 200 } }, "Arcane"))
      const items: Item[] = list.map((x) => {
        const st = str(x.state, 30).toLowerCase()
        const names = arr<string>(x.names)
        return { id: str(x.id, 128), title: (str(names[0] ?? x.name, 120) || str(x.id, 12)).replace(/^\//, ""), subtitle: str(x.image, 160) || undefined, tone: st === "running" ? "ok" : st === "exited" ? "idle" : st === "restarting" ? "busy" : "down", state: cap(st) || str(x.status, 40), actions: st === "running" ? [RESTART, STOP] : [START] } satisfies Item
      })
      return listData(items, o, [{ label: "Running", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}` }], "No containers.", true)
    },
  },
  actions: Object.fromEntries(
    (
      [
        ["start", ["projects", "containers"]],
        ["stop", ["projects", "containers"]],
        ["restart", ["projects", "containers"]],
        ["redeploy", ["projects"]],
      ] as const
    ).map(([a, views]) => [
      a,
      {
        views: [...views],
        target: true,
        targetPattern: ARC_ID,
        async run(c: Connection, t: string | undefined, o: ViewOptions) {
          // Projects go up and down; containers start and stop.
          const kind = views.length === 1 || (await isProject(c, o, t!)) ? "projects" : "containers"
          const verb = kind === "projects" ? ({ start: "up", stop: "down", restart: "restart", redeploy: "redeploy" } as const)[a] : a
          const r = await request(c, `/api/environments/${encodeURIComponent(envOf(o))}/${kind}/${encodeURIComponent(t!)}/${verb}`, { method: "POST", headers: arcKey(c), timeoutMs: 120_000 })
          if (r.status === 403) throw new ServiceError("Arcane refused: the API key's user may not do this.", 403)
          if (r.status === 404) throw new ServiceError("That no longer exists.")
          expectOk(r, "Arcane")
          return { start: "Started.", stop: "Stopped.", restart: "Restarted.", redeploy: "Redeploying." }[a]
        },
      } satisfies ActionDef,
    ]),
  ),
}
async function isProject(c: Connection, o: ViewOptions, id: string) {
  const list = arcList(await getAny(c, `/api/environments/${envOf(o)}/projects`, { headers: arcKey(c), query: { limit: 100 } }, "Arcane"))
  return list.some((p) => str(p.id) === id || str(p.name) === id)
}

// --- Komodo -----------------------------------------------------------------------------------------

const kmHeaders = (c: Connection) => ({ "x-api-key": c.username.trim(), "x-api-secret": c.password.trim() })
async function km(c: Connection, kind: "read" | "execute", type: string, params: Record<string, unknown> = {}) {
  const r = await request(c, `/${kind}`, { headers: kmHeaders(c), json: { type, params }, timeoutMs: kind === "execute" ? 60_000 : undefined })
  if (r.status === 401 || r.status === 403) throw new ServiceError("Komodo refused the API key or secret.", r.status)
  return expectOk(r, "Komodo").json()
}
const KM_STATE: Record<string, "ok" | "idle" | "busy" | "down" | "warn"> = { running: "ok", stopped: "idle", down: "idle", deploying: "busy", restarting: "busy", unhealthy: "warn", unknown: "idle", paused: "idle" }
const komodo: Adapter = {
  async test(c) {
    const v = obj(await km(c, "read", "GetVersion"))
    return `Komodo ${str(v.version, 30)}`
  },
  views: {
    async stacks(c, o) {
      const list = arr(await km(c, "read", "ListStacks"))
      const items: Item[] = list.map((s) => {
        const st = str(obj(s.info).state, 30).toLowerCase()
        return { id: str(s.id, 64), title: str(s.name, 120), tone: KM_STATE[st] ?? "down", state: cap(st) || "Unknown", actions: st === "running" ? [REDEPLOY, RESTART, STOP] : [START] } satisfies Item
      })
      return listData(items, o, [{ label: "Running", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}` }], "No stacks.", true)
    },
    async servers(c, o) {
      const list = arr(await km(c, "read", "ListServers"))
      const items: Item[] = list.map((s) => {
        const st = str(obj(s.info).state, 30)
        return { id: str(s.id, 64), title: str(s.name, 120), tone: st === "Ok" ? "ok" : st === "Disabled" ? "idle" : "down", state: st || "Unknown" } satisfies Item
      })
      return listData(items, o, [{ label: "Reachable", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}` }], "No servers.", true)
    },
  },
  actions: Object.fromEntries(
    (
      [
        ["start", "StartStack"],
        ["stop", "StopStack"],
        ["restart", "RestartStack"],
        ["redeploy", "DeployStack"],
      ] as const
    ).map(([a, type]) => [
      a,
      {
        views: ["stacks"],
        target: true,
        targetPattern: /^[\w-]{1,64}$/,
        async run(c: Connection, t: string | undefined) {
          await km(c, "execute", type, { stack: t })
          return { start: "Starting.", stop: "Stopping.", restart: "Restarting.", redeploy: "Deploying." }[a]
        },
      } satisfies ActionDef,
    ]),
  ),
}

// --- Proxmox Backup Server --------------------------------------------------------------------------

const pbsAuth = (c: Connection) => ({ authorization: `PBSAPIToken=${c.username.trim()}:${c.password.trim()}` })
const pbs: Adapter = {
  async test(c) {
    if (!/^[\w.-]+@[\w.-]+![\w.-]+$/.test(c.username.trim())) throw new ServiceError("The token ID looks like user@realm!name, e.g. specula@pbs!dash.")
    const v = obj((await getObj(c, "/api2/json/version", { headers: pbsAuth(c) }, "Proxmox Backup Server")).data)
    return `Proxmox Backup Server ${str(v.version, 20)}`
  },
  views: {
    async datastores(c, o) {
      const [usage, tasks] = await Promise.all([
        getObj(c, "/api2/json/status/datastore-usage", { headers: pbsAuth(c) }, "Proxmox Backup Server"),
        getObj(c, "/api2/json/nodes/localhost/tasks", { headers: pbsAuth(c), query: { typefilter: "backup", limit: 50, errors: "false" } }, "Proxmox Backup Server").catch(() => ({ data: [] })),
      ])
      const meters: Meter[] = arr(usage.data).map((d) => ({ label: str(d.store, 40), percent: pct(num(d.used), num(d.total)), detail: `${formatBytes(num(d.used))} of ${formatBytes(num(d.total))}` }))
      const items: Item[] = arr(obj(tasks).data).map((t) => {
        const st = str(t.status, 120)
        const ok = st === "OK"
        const running = !t.endtime
        return { id: str(t.upid, 200).slice(0, 120), title: str(t.worker_id, 120).replace(/^[^:]*:/, "") || "Backup", subtitle: str(t.user, 60) || undefined, tone: running ? "busy" : ok ? "ok" : /WARNINGS/.test(st) ? "warn" : "down", state: running ? "Running" : ok ? "OK" : st.slice(0, 60), when: num(t.starttime) ? new Date(num(t.starttime) * 1000).toISOString() : undefined } satisfies Item
      })
      const failed = items.filter((i) => i.tone === "down").length
      return { ...listData(items, o, [{ label: "Backups listed", value: String(items.length) }, { label: "Failed", value: String(failed), tone: failed ? "down" : "ok" }], "No backups yet."), meters }
    },
  },
}

// --- Duplicati (2.1+) -------------------------------------------------------------------------------

const dupTokens = sessionStore<string>()
const dupGuard = loginGuard()
async function dup(c: Connection, path: string, method: "GET" | "POST" = "GET", retry = true): Promise<unknown> {
  let token = dupTokens.get(c)
  if (!token) {
    dupGuard.check(c)
    const r = await request(c, "/api/v1/auth/login", { json: { Password: c.password, RememberMe: false } })
    if (r.status === 401 || r.status === 400) {
      dupGuard.fail(c, "Duplicati refused the password.")
      throw new ServiceError("Duplicati refused the password.", 401)
    }
    token = str(obj(expectOk(r, "Duplicati").json()).AccessToken, 4000)
    if (!token) throw new ServiceError("Duplicati sent no token (version 2.1 or newer?).")
    dupGuard.ok(c)
    dupTokens.set(c, token)
  }
  const r = await request(c, path, { method, headers: { authorization: `Bearer ${token}` }, json: method === "POST" ? {} : undefined })
  if (r.status === 401 && retry) {
    dupTokens.drop(c)
    return dup(c, path, method, false)
  }
  expectOk(r, "Duplicati")
  try {
    return r.json()
  } catch {
    return {}
  }
}
const RUN_BACKUP: ActionRef = { id: "run", label: "Back up now", icon: "archive", confirm: "Back up now?" }
const duplicati: Adapter = {
  async test(c) {
    dupTokens.drop(c)
    const list = arr(await dup(c, "/api/v1/backups"))
    return `Duplicati, ${plural(list.length, "backup")}`
  },
  views: {
    async backups(c, o) {
      const list = arr(await dup(c, "/api/v1/backups"))
      const items: Item[] = list.map((x) => {
        const b = obj(x.Backup)
        const m = obj(b.Metadata)
        const lastErr = str(m.LastErrorDate, 40)
        const lastOk = str(m.LastBackupFinished ?? m.LastBackupDate, 40)
        const failed = !!lastErr && (!lastOk || lastErr > lastOk)
        return { id: str(b.ID, 20), title: str(b.Name, 120), subtitle: str(b.Description, 120) || undefined, tone: failed ? "down" : lastOk ? "ok" : "idle", state: failed ? "Failed" : lastOk ? "OK" : "Never run", when: iso(lastOk.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z")), meta: [num(m.SourceFilesSize) ? formatBytes(num(m.SourceFilesSize)) : ""].filter(Boolean), actions: /^\d{1,9}$/.test(str(b.ID)) ? [RUN_BACKUP] : undefined } satisfies Item
      })
      return listData(items, o, [{ label: "Backups", value: String(items.length) }, { label: "Failed", value: String(items.filter((i) => i.tone === "down").length) }], "No backups.", true)
    },
  },
  actions: {
    run: {
      views: ["backups"],
      target: true,
      targetPattern: /^\d{1,9}$/,
      async run(c, t) {
        await dup(c, `/api/v1/backup/${t}/start`, "POST")
        return "Backup started."
      },
    },
  },
  forget: (c) => dupTokens.drop(c),
}

// --- Tailscale --------------------------------------------------------------------------------------

const tailscale: Adapter = {
  async test(c) {
    const d = await getObj(c, "/api/v2/tailnet/-/devices", { headers: bearer(c) }, "Tailscale")
    return `Tailscale, ${plural(arr(d.devices).length, "device")}`
  },
  views: {
    async devices(c, o) {
      const d = await getObj(c, "/api/v2/tailnet/-/devices", { headers: bearer(c), query: { fields: "default" } }, "Tailscale")
      const now = Date.now()
      const items: Item[] = arr(d.devices).map((x) => {
        const seen = Date.parse(str(x.lastSeen))
        const online = x.connectedToControl === true || (Number.isFinite(seen) && now - seen < 5 * 60_000)
        const expires = Date.parse(str(x.expires))
        const soon = !x.keyExpiryDisabled && Number.isFinite(expires) && expires - now < 14 * 86_400_000
        return { id: str(x.id, 64), title: str(x.hostname, 80) || str(x.name, 120), subtitle: arr<string>(x.addresses)[0] ?? undefined, tone: soon ? "warn" : online ? "ok" : "idle", state: online ? "Online" : "Offline", meta: [str(x.os, 30), x.updateAvailable === true ? "update available" : "", soon ? "key expires soon" : ""].filter(Boolean), when: online ? undefined : iso(x.lastSeen) } satisfies Item
      })
      return listData(items, o, [{ label: "Online", value: `${items.filter((i) => i.state === "Online").length} / ${items.length}` }], "No devices.", true)
    },
  },
}

// --- Cloudflare tunnels -----------------------------------------------------------------------------

const cloudflare: Adapter = {
  async test(c) {
    if (!/^[0-9a-f]{32}$/.test(c.username.trim())) throw new ServiceError("The account ID is 32 hexadecimal characters (on the account's overview page).")
    const r = await getObj(c, `/client/v4/accounts/${c.username.trim()}/cfd_tunnel`, { headers: bearer(c), query: { is_deleted: "false", per_page: 1 } }, "Cloudflare")
    if (r.success !== true) throw new ServiceError("Cloudflare refused the request.")
    return "Cloudflare Tunnels"
  },
  views: {
    async tunnels(c, o) {
      const r = await getObj(c, `/client/v4/accounts/${c.username.trim()}/cfd_tunnel`, { headers: bearer(c), query: { is_deleted: "false", per_page: 50 } }, "Cloudflare")
      const items: Item[] = arr(r.result).map((t) => {
        const st = str(t.status, 20)
        return { id: str(t.id, 64), title: str(t.name, 120), tone: st === "healthy" ? "ok" : st === "degraded" ? "warn" : st === "inactive" ? "idle" : "down", state: cap(st), meta: [plural(arr(t.connections).length, "connection")] } satisfies Item
      })
      const bad = items.filter((i) => i.tone === "down" || i.tone === "warn").length
      return listData(items, o, [{ label: "Healthy", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}`, tone: bad ? "warn" : "ok" }], "No tunnels.", true)
    },
  },
}

// --- authentik --------------------------------------------------------------------------------------

const authentik: Adapter = {
  async test(c) {
    const v = await getObj(c, "/api/v3/admin/version/", { headers: bearer(c) }, "authentik")
    return `authentik ${str(v.version_current, 30)}`
  },
  views: {
    async overview(c, o) {
      const since = new Date(Date.now() - 86_400_000).toISOString()
      const [users, failed, logins] = await Promise.all([
        getObj(c, "/api/v3/core/users/", { headers: bearer(c), query: { page_size: 1 } }, "authentik"),
        getObj(c, "/api/v3/events/events/", { headers: bearer(c), query: { action: "login_failed", ordering: "-created", page_size: Math.min(50, o.limit) } }, "authentik"),
        getObj(c, "/api/v3/events/events/", { headers: bearer(c), query: { action: "login", page_size: 1 } }, "authentik"),
      ])
      const items: Item[] = arr(failed.results).map((e) => ({ id: str(e.pk, 40), title: str(obj(e.context).username, 80) || str(obj(e.user).username, 80) || "Unknown user", subtitle: str(e.client_ip, 45) || undefined, tone: "warn", state: "Failed login", when: iso(e.created) }))
      const recent = items.filter((i) => (i.when ?? "") >= since).length
      return listData(items, o, [
        { label: "Users", value: String(num(obj(users.pagination).count)) },
        { label: "Logins", value: String(num(obj(logins.pagination).count)) },
        { label: "Failed (24 h)", value: String(recent), tone: recent ? "warn" : "ok" },
      ], "No failed logins.")
    },
  },
}

// --- Nginx Proxy Manager ----------------------------------------------------------------------------

const npmTokens = sessionStore<string>()
const npmGuard = loginGuard()
async function npmGet(c: Connection, path: string, retry = true): Promise<unknown> {
  let token = npmTokens.get(c)
  if (!token) {
    npmGuard.check(c)
    const r = await request(c, "/api/tokens", { json: { identity: c.username, secret: c.password } })
    if (r.status === 401 || r.status === 400) {
      npmGuard.fail(c, "Nginx Proxy Manager refused the email or password.")
      throw new ServiceError("Nginx Proxy Manager refused the email or password.", 401)
    }
    token = str(obj(expectOk(r, "Nginx Proxy Manager").json()).token, 4000)
    if (!token) throw new ServiceError("Nginx Proxy Manager sent no token.")
    npmGuard.ok(c)
    npmTokens.set(c, token)
  }
  const r = await request(c, path, { headers: { authorization: `Bearer ${token}` } })
  if (r.status === 401 && retry) {
    npmTokens.drop(c)
    return npmGet(c, path, false)
  }
  return expectOk(r, "Nginx Proxy Manager").json()
}
const npm: Adapter = {
  async test(c) {
    npmTokens.drop(c)
    const hosts = arr(await npmGet(c, "/api/nginx/proxy-hosts"))
    return `Nginx Proxy Manager, ${plural(hosts.length, "proxy host")}`
  },
  views: {
    async hosts(c, o) {
      const [hosts, certs] = await Promise.all([npmGet(c, "/api/nginx/proxy-hosts"), npmGet(c, "/api/nginx/certificates").catch(() => [])])
      const now = Date.now()
      const certItems: Item[] = arr(certs)
        .map((x) => ({ x, exp: Date.parse(str(x.expires_on).replace(" ", "T") + (/Z|[+-]\d\d:?\d\d$/.test(str(x.expires_on)) ? "" : "Z")) }))
        .filter(({ exp }) => Number.isFinite(exp) && exp - now < 21 * 86_400_000)
        .map(({ x, exp }) => ({ id: `cert-${num(x.id)}`, title: arr<string>(x.domain_names).join(", ").slice(0, 160) || str(x.nice_name, 120), tone: exp < now ? "down" : "warn", state: exp < now ? "Certificate expired" : "Certificate expires soon", when: new Date(exp).toISOString() }))
      const hostItems: Item[] = arr(hosts).map((h) => {
        const on = h.enabled === true || num(h.enabled) === 1
        const online = obj(h.meta).nginx_online !== false
        return { id: `host-${num(h.id)}`, title: arr<string>(h.domain_names).join(", ").slice(0, 160), subtitle: `${str(h.forward_scheme, 6)}://${str(h.forward_host, 120)}:${num(h.forward_port)}`, tone: !on ? "idle" : online ? "ok" : "down", state: !on ? "Disabled" : online ? "Online" : "Error" } satisfies Item
      })
      return listData([...certItems, ...hostItems], o, [{ label: "Proxy hosts", value: String(hostItems.length) }, { label: "Certificates due", value: String(certItems.length), tone: certItems.length ? "warn" : "ok" }], "No proxy hosts.", true)
    },
  },
  forget: (c) => npmTokens.drop(c),
}

// --- CrowdSec (LAPI, bouncer key) -------------------------------------------------------------------

const csKey = header("x-api-key")
const crowdsec: Adapter = {
  async test(c) {
    const r = await request(c, "/v1/decisions", { headers: csKey(c) })
    if (r.status === 403 || r.status === 401) throw new ServiceError("CrowdSec refused the bouncer key.", r.status)
    expectOk(r, "CrowdSec")
    return "CrowdSec Local API"
  },
  views: {
    async decisions(c, o) {
      const r = await request(c, "/v1/decisions", { headers: csKey(c), maxBytes: 16 * 1024 * 1024 })
      if (r.status === 403 || r.status === 401) throw new ServiceError("CrowdSec refused the bouncer key.", r.status)
      const text = expectOk(r, "CrowdSec").text().trim()
      const list = text === "null" || !text ? [] : arr(JSON.parse(text))
      const items: Item[] = list.slice(0, 500).map((d) => ({ id: String(num(d.id)), title: str(d.value, 60), subtitle: str(d.scenario, 120) || undefined, tone: str(d.type) === "ban" ? "down" : "warn", state: cap(str(d.type, 20)), meta: [str(d.duration, 30) ? `${str(d.duration, 30)} left` : "", str(d.origin, 20)].filter(Boolean) }))
      const byScenario = new Map<string, number>()
      for (const d of list) byScenario.set(str(d.scenario, 80), (byScenario.get(str(d.scenario, 80)) ?? 0) + 1)
      const top = [...byScenario.entries()].sort((a, b) => b[1] - a[1])[0]
      const stats: Stat[] = [{ label: "Active decisions", value: String(list.length), tone: list.length ? "warn" : "ok" }, ...(top ? [{ label: "Most common", value: `${top[0].split("/").pop()} (${top[1]})` }] : [])]
      return listData(items, o, stats, "No active decisions.")
    },
  },
}

// --- Gitea / Forgejo --------------------------------------------------------------------------------

const giteaKey = (c: Connection) => ({ authorization: `token ${c.apiKey.trim()}` })
const READ: ActionRef = { id: "read", label: "Mark as read", icon: "check" }
const gitea: Adapter = {
  async test(c) {
    const u = await getObj(c, "/api/v1/user", { headers: giteaKey(c) }, "Gitea")
    const v = await getObj(c, "/api/v1/version", { headers: giteaKey(c) }, "Gitea").catch(() => ({}) as Record<string, unknown>)
    return `${/forgejo|\+gitea/i.test(str(v.version)) ? "Forgejo" : "Gitea"} ${str(v.version, 40)} (${str(u.login, 60)})`
  },
  views: {
    async notifications(c, o) {
      const list = arr(await getAny(c, "/api/v1/notifications", { headers: giteaKey(c), query: { limit: Math.min(50, o.limit), "status-types": "unread" } }, "Gitea"))
      const items: Item[] = list.map((n) => {
        const s = obj(n.subject)
        return { id: String(num(n.id)), title: str(s.title, 200), subtitle: str(obj(n.repository).full_name, 120) || undefined, tone: str(s.state) === "open" ? "warn" : "idle", state: cap(str(s.type, 20)) || "Notification", when: iso(n.updated_at), actions: [READ] } satisfies Item
      })
      const count = await getObj(c, "/api/v1/notifications/new", { headers: giteaKey(c) }, "Gitea").catch(() => ({}) as Record<string, unknown>)
      return listData(items, o, [{ label: "Unread", value: String(count.new !== undefined ? num(count.new) : items.length) }], "No unread notifications.")
    },
  },
  actions: {
    read: {
      views: ["notifications"],
      target: true,
      targetPattern: /^\d{1,12}$/,
      async run(c, t) {
        const r = await request(c, `/api/v1/notifications/threads/${t}`, { method: "PATCH", headers: giteaKey(c), query: { "to-status": "read" } })
        expectOk(r, "Gitea")
        return "Marked as read."
      },
    },
  },
}

// --- Vikunja ----------------------------------------------------------------------------------------

const DONE: ActionRef = { id: "done", label: "Done", icon: "check" }
const vikunja: Adapter = {
  async test(c) {
    const info = await getObj(c, "/api/v1/info", {}, "Vikunja")
    await getAny(c, "/api/v1/tasks/all", { headers: bearer(c), query: { per_page: 1 } }, "Vikunja")
    return `Vikunja ${str(info.version, 30)}`
  },
  views: {
    async tasks(c, o) {
      const list = arr(await getAny(c, "/api/v1/tasks/all", { headers: bearer(c), query: { filter: "done = false", sort_by: "due_date", order_by: "asc", per_page: 50 } }, "Vikunja"))
      const now = Date.now()
      const items: Item[] = list
        .filter((t) => t.done !== true)
        .map((t) => {
          const due = str(t.due_date, 40)
          const dueMs = due && !due.startsWith("0001") ? Date.parse(due) : NaN
          return { id: String(num(t.id)), title: str(t.title, 200), tone: Number.isFinite(dueMs) && dueMs < now ? "down" : num(t.priority) >= 3 ? "warn" : "idle", state: Number.isFinite(dueMs) ? (dueMs < now ? "Overdue" : "Due") : "Open", when: Number.isFinite(dueMs) ? new Date(dueMs).toISOString() : undefined, actions: [DONE] } satisfies Item
        })
      return listData(items, o, [{ label: "Open", value: String(items.length) }, { label: "Overdue", value: String(items.filter((i) => i.state === "Overdue").length) }], "Nothing to do.")
    },
  },
  actions: {
    done: {
      views: ["tasks"],
      target: true,
      targetPattern: /^\d{1,12}$/,
      async run(c, t) {
        const r = await request(c, `/api/v1/tasks/${t}`, { method: "POST", headers: bearer(c), json: { done: true } })
        if (r.status === 403) throw new ServiceError("Vikunja refused: the token needs tasks: update.", 403)
        expectOk(r, "Vikunja")
        return "Done."
      },
    },
  },
}

// --- Firefly III ------------------------------------------------------------------------------------

const firefly: Adapter = {
  async test(c) {
    const a = obj((await getObj(c, "/api/v1/about", { headers: { ...bearer(c), accept: "application/vnd.api+json" } }, "Firefly III")).data)
    return `Firefly III ${str(a.version, 30)}`
  },
  views: {
    async summary(c): Promise<ServiceData> {
      const now = new Date()
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10)
      const end = now.toISOString().slice(0, 10)
      const s = await getObj(c, "/api/v1/summary/basic", { headers: { ...bearer(c), accept: "application/vnd.api+json" }, query: { start, end } }, "Firefly III")
      const pick = (prefix: string) => Object.entries(s).filter(([k]) => k.startsWith(prefix)).slice(0, 2).map(([, v]) => obj(v))
      const stats: Stat[] = [
        ...pick("balance-in-").map((v) => ({ label: "Balance", value: str(v.value_parsed, 40) })),
        ...pick("spent-in-").map((v) => ({ label: "Spent", value: str(v.value_parsed, 40) })),
        ...pick("earned-in-").map((v) => ({ label: "Earned", value: str(v.value_parsed, 40) })),
        ...pick("left-to-spend-in-").map((v) => ({ label: "Left to spend", value: str(v.value_parsed, 40) })),
        ...pick("net-worth-in-").map((v) => ({ label: "Net worth", value: str(v.value_parsed, 40) })),
      ]
      return { stats: stats.slice(0, 8), empty: stats.length ? undefined : "No data for this month." }
    },
  },
}

// --- FreshRSS (Google Reader API) -------------------------------------------------------------------

const frTokens = sessionStore<string>()
const frGuard = loginGuard()
async function fr(c: Connection, path: string, query: Record<string, string | number> = {}, retry = true): Promise<Record<string, unknown>> {
  let auth = frTokens.get(c)
  if (!auth) {
    frGuard.check(c)
    const r = await request(c, "/api/greader.php/accounts/ClientLogin", { form: { Email: c.username, Passwd: c.password } })
    const m = /Auth=(\S+)/.exec(r.text())
    if (r.status !== 200 || !m) {
      frGuard.fail(c, "FreshRSS refused the username or API password.")
      throw new ServiceError("FreshRSS refused the username or API password (is the API allowed?).", 401)
    }
    frGuard.ok(c)
    auth = m[1].slice(0, 300)
    frTokens.set(c, auth)
  }
  const r = await request(c, `/api/greader.php${path}`, { headers: { authorization: `GoogleLogin auth=${auth}` }, query: { output: "json", ...query } })
  if (r.status === 401 && retry) {
    frTokens.drop(c)
    return fr(c, path, query, false)
  }
  return obj(expectOk(r, "FreshRSS").json())
}
const freshrss: Adapter = {
  async test(c) {
    frTokens.drop(c)
    await fr(c, "/reader/api/0/unread-count")
    return "FreshRSS"
  },
  views: {
    async unread(c, o) {
      const [counts, items] = await Promise.all([fr(c, "/reader/api/0/unread-count"), fr(c, "/reader/api/0/stream/contents/user/-/state/com.google/reading-list", { xt: "user/-/state/com.google/read", n: Math.min(50, o.limit) })])
      const total = arr(counts.unreadcounts).filter((u) => /reading-list$/.test(str(u.id))).map((u) => num(u.count))[0] ?? arr(counts.unreadcounts).reduce((n, u) => (str(u.id).startsWith("feed/") ? n + num(u.count) : n), 0)
      const list: Item[] = arr(items.items).map((x, i) => ({ id: String(i), title: str(x.title, 200), subtitle: str(obj(x.origin).title, 120) || undefined, tone: "idle", state: "Unread", when: num(x.published) ? new Date(num(x.published) * 1000).toISOString() : undefined }))
      return { ...listData(list, o, [{ label: "Unread", value: String(total) }], "All read."), more: Math.max(0, total - list.length) }
    },
  },
  forget: (c) => frTokens.drop(c),
}

// --- changedetection.io -----------------------------------------------------------------------------

const cdKey = header("x-api-key")
const CD_RECHECK: ActionRef = { id: "recheck", label: "Check now", icon: "refresh" }
const changedetection: Adapter = {
  async test(c) {
    const w = await getObj(c, "/api/v1/watch", { headers: cdKey(c) }, "changedetection.io")
    return `changedetection.io, ${plural(Object.keys(w).length, "watch", "watches")}`
  },
  views: {
    async watches(c, o) {
      const w = await getObj(c, "/api/v1/watch", { headers: cdKey(c) }, "changedetection.io")
      const items: Item[] = Object.entries(w).map(([uuid, v]) => {
        const x = obj(v)
        const unseen = x.viewed === false
        const err = str(x.last_error, 200)
        return { id: uuid.slice(0, 40), title: str(x.title, 160) || str(x.url, 160), subtitle: str(x.url, 200).replace(/^https?:\/\//, ""), tone: err ? "down" : unseen ? "warn" : "idle", state: err ? "Error" : unseen ? "Changed" : "Seen", meta: err ? [err] : [], when: num(x.last_changed) ? new Date(num(x.last_changed) * 1000).toISOString() : undefined, actions: /^[0-9a-f-]{36}$/.test(uuid) ? [CD_RECHECK] : undefined } satisfies Item
      })
      items.sort((a, b) => (b.when ?? "").localeCompare(a.when ?? ""))
      return listData(items, o, [{ label: "Watches", value: String(items.length) }, { label: "Unseen changes", value: String(items.filter((i) => i.state === "Changed").length) }], "No watches.", true)
    },
  },
  actions: {
    recheck: {
      views: ["watches"],
      target: true,
      targetPattern: /^[0-9a-f-]{36}$/,
      async run(c, t) {
        expectOk(await request(c, `/api/v1/watch/${t}`, { headers: cdKey(c), query: { recheck: 1 } }), "changedetection.io")
        return "Queued for a check."
      },
    },
  },
}

// --- Syncthing --------------------------------------------------------------------------------------

const stKey = header("x-api-key")
const RESCAN: ActionRef = { id: "rescan", label: "Rescan", icon: "scan" }
const syncthing: Adapter = {
  async test(c) {
    const v = await getObj(c, "/rest/system/version", { headers: stKey(c) }, "Syncthing")
    return `Syncthing ${str(v.version, 30)}`
  },
  views: {
    async folders(c, o) {
      const [cfg, conns] = await Promise.all([getObj(c, "/rest/config", { headers: stKey(c) }, "Syncthing"), getObj(c, "/rest/system/connections", { headers: stKey(c) }, "Syncthing")])
      const folders = arr(cfg.folders).slice(0, 30)
      const items: Item[] = await Promise.all(
        folders.map(async (f) => {
          const id = str(f.id, 64)
          const s = await getObj(c, "/rest/db/status", { headers: stKey(c), query: { folder: id } }, "Syncthing").catch(() => ({}) as Record<string, unknown>)
          const state = str(s.state, 30)
          const need = num(s.needFiles)
          const err = num(s.errors) + num(s.pullErrors)
          return { id, title: str(f.label, 80) || id, subtitle: str(f.path, 200) || undefined, tone: f.paused === true ? "idle" : err ? "down" : state === "idle" && !need ? "ok" : "busy", state: f.paused === true ? "Paused" : err ? `${err} errors` : state === "idle" && !need ? "Up to date" : need ? `${need} to sync` : cap(state.replace(/-/g, " ")), meta: [num(s.globalBytes) ? formatBytes(num(s.globalBytes)) : ""].filter(Boolean), actions: /^[\w.-]{1,64}$/.test(id) ? [RESCAN] : undefined } satisfies Item
        }),
      )
      const devs = Object.values(obj(conns.connections)).map(obj)
      return listData(items, o, [{ label: "Devices connected", value: `${devs.filter((d) => d.connected === true).length} / ${devs.length}` }, { label: "Folders", value: String(items.length) }], "No folders.", true)
    },
  },
  actions: {
    rescan: {
      views: ["folders"],
      target: true,
      targetPattern: /^[\w.-]{1,64}$/,
      async run(c, t) {
        expectOk(await request(c, "/rest/db/scan", { method: "POST", headers: stKey(c), query: { folder: t! } }), "Syncthing")
        return "Rescan started."
      },
    },
  },
}

export const BEYOND_ADAPTERS = { portainer, arcane, komodo, pbs, duplicati, tailscale, cloudflare, authentik, npm, crowdsec, gitea, vikunja, firefly, freshrss, changedetection, syncthing }
