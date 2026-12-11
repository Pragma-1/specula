import { WebSocket } from "undici"
import type { ActionRef, Item, Meter, ServiceData, Tone } from "@/lib/integrations/catalog"
import type { Connection } from "@/lib/server/secrets"
import { formatBytes, formatDuration } from "@/lib/utils"
import { ServiceError, arr, basicAuth, dispatcherFor, expectOk, getJson, num, obj, pct, request, str, urlFor } from "@/lib/server/integrations/http"
import type { ActionDef, Adapter } from "@/lib/server/integrations/types"

// --- Proxmox VE (PVEAuditor to view; VM.PowerMgmt for the power buttons) --------------------------

const pve = (c: Connection) => ({ authorization: `PVEAPIToken=${c.username.trim()}=${c.apiKey.trim()}` })
const TOKEN_ID = /^[\w.-]+@[\w.-]+![\w.-]+$/

async function resources(c: Connection) {
  return arr(obj(await getJson(c, "/api2/json/cluster/resources", { headers: pve(c) }, "Proxmox")).data)
}

const GUEST_ID = /^(qemu|lxc)\/\d{1,9}$/
const NODE = /^[\w.-]{1,64}$/

const GUEST_ACTIONS: Record<string, ActionRef> = {
  start: { id: "start", label: "Start", icon: "play", confirm: "Start?" },
  shutdown: { id: "shutdown", label: "Shut down", icon: "power", confirm: "Shut down?" },
  reboot: { id: "reboot", label: "Reboot", icon: "rotate", confirm: "Reboot?" },
  stop: { id: "stop", label: "Stop (hard)", icon: "stop", confirm: "Cut power?" },
  resume: { id: "resume", label: "Resume", icon: "play", confirm: "Resume?" },
  snapshot: { id: "snapshot", label: "Take a snapshot", icon: "camera", confirm: "Snapshot?" },
}

/** A guest that exists (not a template), with its node, looked up afresh. */
async function guest(c: Connection, target: string) {
  const g = (await resources(c)).find((r) => r.id === target && r.template !== 1)
  if (!g) throw new ServiceError("That guest no longer exists.")
  const node = str(g.node, 64)
  const vmid = num(g.vmid)
  if (!NODE.test(node) || !Number.isInteger(vmid) || vmid <= 0) throw new ServiceError("Proxmox sent something unexpected.")
  const type = g.type === "lxc" ? "lxc" : "qemu"
  return { g, node, vmid, type, name: str(g.name, 60) || `${type === "lxc" ? "CT" : "VM"} ${vmid}` }
}

const snapshotAction: ActionDef = {
  views: ["guests"],
  target: true,
  targetPattern: GUEST_ID,
  async run(c, target) {
    const { node, vmid, type, name } = await guest(c, target!)
    const d = new Date()
    const p2 = (n: number) => String(n).padStart(2, "0")
    // Proxmox: a letter first, then letters, digits, _ and -.
    const snap = `specula_${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}_${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}`
    const r = await request(c, `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}/snapshot`, { method: "POST", headers: pve(c), form: { snapname: snap, description: "Taken from the Specula dashboard" } })
    if (r.status === 403) throw new ServiceError("Proxmox denied it: the token needs VM.Snapshot on this guest (e.g. the role PVEVMAdmin, or your own role with VM.Snapshot).", 403)
    expectOk(r, "Proxmox")
    return `Taking snapshot ${snap} of ${name}.`
  },
}

/** Power actions of a guest: looked up afresh, so the node is the one it runs on now. */
function guestAction(action: "start" | "shutdown" | "reboot" | "stop" | "resume", allowed: string[]): ActionDef {
  return {
    views: ["guests"],
    target: true,
    targetPattern: GUEST_ID,
    async run(c, target) {
      const g = (await resources(c)).find((r) => r.id === target && r.template !== 1)
      if (!g) throw new ServiceError("That guest no longer exists.")
      if (!allowed.includes(str(g.status))) throw new ServiceError(`It is ${str(g.status, 20) || "in another state"} now. Reload and try again.`)
      const node = str(g.node, 64)
      const vmid = num(g.vmid)
      if (!NODE.test(node) || !Number.isInteger(vmid) || vmid <= 0) throw new ServiceError("Proxmox sent something unexpected.")
      const type = g.type === "lxc" ? "lxc" : "qemu"
      const r = await request(c, `/api2/json/nodes/${encodeURIComponent(node)}/${type}/${vmid}/status/${action}`, { method: "POST", headers: pve(c), form: {} })
      if (r.status === 403) throw new ServiceError("Proxmox denied it: the token needs VM.PowerMgmt (role PVEVMUser) on this guest.", 403)
      expectOk(r, "Proxmox")
      const name = str(g.name, 60) || `${type === "lxc" ? "CT" : "VM"} ${vmid}`
      return { start: `Starting ${name}.`, shutdown: `Shutting down ${name}.`, reboot: `Rebooting ${name}.`, stop: `Stopped ${name}.`, resume: `Resuming ${name}.` }[action]
    },
  }
}

const proxmox: Adapter = {
  async test(c) {
    if (!TOKEN_ID.test(c.username.trim())) throw new ServiceError("The token ID looks like user@realm!name, e.g. specula@pve!dashboard.")
    const v = obj(obj(await getJson(c, "/api2/json/version", { headers: pve(c) }, "Proxmox")).data)
    if (!str(v.version)) throw new ServiceError("That doesn't look like Proxmox VE.")
    const nodes = (await resources(c)).filter((r) => r.type === "node")
    if (!nodes.length) throw new ServiceError("The token works but sees no nodes. Give it the role PVEAuditor on /.")
    return `Proxmox VE ${str(v.version, 40)}, ${nodes.length} node${nodes.length === 1 ? "" : "s"}`
  },
  views: {
    async resources(c): Promise<ServiceData> {
      const all = await resources(c)
      const nodes = all.filter((r) => r.type === "node").sort((a, b) => str(a.node).localeCompare(str(b.node)))
      const meters: Meter[] = []
      for (const n of nodes) {
        const name = str(n.node, 60)
        if (n.status !== "online") {
          meters.push({ label: `${name}: offline`, percent: 0 })
          continue
        }
        meters.push({ label: `${name} CPU`, percent: num(n.cpu) * 100, detail: `${(num(n.cpu) * 100).toFixed(0)} % of ${num(n.maxcpu)} cores` })
        meters.push({ label: `${name} memory`, percent: pct(num(n.mem), num(n.maxmem)), detail: `${formatBytes(num(n.mem))} of ${formatBytes(num(n.maxmem))}` })
      }
      const storage = all.filter((r) => r.type === "storage" && r.status === "available" && num(r.maxdisk) > 0)
      // Shared storage shows up once per node: count it once.
      const seen = new Set<string>()
      for (const s of storage.sort((a, b) => str(a.storage).localeCompare(str(b.storage)))) {
        const k = r(s)
        if (seen.has(k)) continue
        seen.add(k)
        meters.push({ label: `${str(s.storage, 60)}${s.shared ? "" : ` (${str(s.node, 40)})`}`, percent: pct(num(s.disk), num(s.maxdisk)), detail: `${formatBytes(num(s.disk))} of ${formatBytes(num(s.maxdisk))}` })
      }
      const guests = all.filter((g) => (g.type === "qemu" || g.type === "lxc") && g.template !== 1)
      const running = guests.filter((g) => g.status === "running").length
      return {
        stats: [
          { label: "Nodes online", value: `${nodes.filter((n) => n.status === "online").length} / ${nodes.length}`, tone: nodes.every((n) => n.status === "online") ? "ok" : "down" },
          { label: "Guests running", value: `${running} / ${guests.length}` },
        ],
        meters,
      }
      function r(s: Record<string, unknown>) {
        return s.shared ? str(s.storage) : `${str(s.node)}/${str(s.storage)}`
      }
    },
    async guests(c, o): Promise<ServiceData> {
      const guests = (await resources(c)).filter((g) => (g.type === "qemu" || g.type === "lxc") && g.template !== 1)
      const items: Item[] = guests
        .map((g) => {
          const status = str(g.status)
          const tone: Tone = status === "running" ? "ok" : status === "paused" ? "warn" : "idle"
          return {
            id: str(g.id, 60),
            title: str(g.name, 120) || `${g.type === "lxc" ? "CT" : "VM"} ${num(g.vmid)}`,
            subtitle: `${g.type === "lxc" ? "Container" : "VM"} ${num(g.vmid)} on ${str(g.node, 60)}`,
            tone,
            state: status ? status[0].toUpperCase() + status.slice(1) : "Unknown",
            meta:
              status === "running"
                ? [`CPU ${(num(g.cpu) * 100).toFixed(0)} %`, `RAM ${formatBytes(num(g.mem))} / ${formatBytes(num(g.maxmem))}`, `up ${formatDuration(num(g.uptime))}`]
                : [],
            actions: GUEST_ID.test(str(g.id))
              ? status === "running"
                ? [GUEST_ACTIONS.shutdown, GUEST_ACTIONS.reboot, GUEST_ACTIONS.stop, GUEST_ACTIONS.snapshot]
                : status === "paused"
                  ? [GUEST_ACTIONS.resume, GUEST_ACTIONS.stop, GUEST_ACTIONS.snapshot]
                  : status === "stopped"
                    ? [GUEST_ACTIONS.start, GUEST_ACTIONS.snapshot]
                    : undefined
              : undefined,
          } satisfies Item
        })
        .sort((a, b) => (a.tone === b.tone ? a.title.localeCompare(b.title) : a.tone === "ok" ? -1 : b.tone === "ok" ? 1 : 0))
      return {
        stats: [{ label: "Running", value: `${items.filter((i) => i.tone === "ok").length} / ${items.length}` }],
        items: items.slice(0, o.limit),
        more: Math.max(0, items.length - o.limit),
        empty: "No virtual machines or containers.",
      }
    },
  },
  actions: {
    start: guestAction("start", ["stopped"]),
    shutdown: guestAction("shutdown", ["running"]),
    reboot: guestAction("reboot", ["running"]),
    stop: guestAction("stop", ["running", "paused"]),
    resume: guestAction("resume", ["paused"]),
    snapshot: snapshotAction,
  },
}

// --- TrueNAS (JSON-RPC 2.0 over WebSocket; the REST API is gone in TrueNAS 26) ------------------

async function truenasCall(c: Connection, calls: Array<[string, unknown[]]>): Promise<unknown[]> {
  const http = urlFor(c, "/api/current")
  if (http.protocol !== "https:") throw new ServiceError("TrueNAS needs https://: it revokes an API key that is sent unencrypted.")
  const wsUrl = `wss://${http.host}${http.pathname}`
  return await new Promise<unknown[]>((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { dispatcher: dispatcherFor(c) } as never)
    const results: unknown[] = []
    let step = -1 // -1 = logging in
    let done = false
    const finish = (err?: Error) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {}
      if (err) reject(err)
      else resolve(results)
    }
    const timer = setTimeout(() => finish(new ServiceError("No answer within 10 seconds.")), 10_000)
    const send = (id: number, method: string, params: unknown[]) => ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
    ws.addEventListener("open", () =>
      send(0, "auth.login_ex", [{ mechanism: "API_KEY_PLAIN", username: c.username.trim() || "truenas_admin", api_key: c.apiKey.trim() }]),
    )
    ws.addEventListener("error", (e) => {
      const msg = String((e as unknown as { error?: { cause?: { code?: string }; message?: string } }).error?.cause?.code ?? "")
      finish(new ServiceError(/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(msg) ? "The certificate isn't trusted. Turn on “Accept self-signed certificates” if TrueNAS uses its own." : "Can't open TrueNAS' API connection. Is this TrueNAS 24.10 or newer, over https?"))
    })
    ws.addEventListener("close", () => finish(new ServiceError("TrueNAS closed the connection.")))
    ws.addEventListener("message", (ev) => {
      let msg: Record<string, unknown>
      try {
        if (typeof ev.data !== "string" || ev.data.length > 8 * 1024 * 1024) throw new Error()
        msg = JSON.parse(ev.data)
      } catch {
        return finish(new ServiceError("TrueNAS sent something unexpected."))
      }
      if (msg.id !== step + 1) return
      if (msg.error) {
        const e = obj(msg.error)
        return finish(new ServiceError(`TrueNAS: ${str(obj(e.data).reason, 160) || str(e.message, 160) || "request failed"}`))
      }
      if (step === -1) {
        if (obj(msg.result).response_type !== "SUCCESS") return finish(new ServiceError("TrueNAS refused the username or API key.", 401))
      } else results.push(msg.result)
      step++
      if (step >= calls.length) return finish()
      const [method, params] = calls[step]
      send(step + 1, method, params)
    })
  })
}

const POOL = /^[A-Za-z0-9][\w.:-]{0,63}$/
const SCRUB: ActionRef = { id: "scrub", label: "Scrub now", icon: "scan", confirm: "Scrub now?" }
const POOL_SNAPSHOT: ActionRef = { id: "snapshot", label: "Take a snapshot", icon: "camera", confirm: "Snapshot?" }
const RUN_TASK: ActionRef = { id: "run", label: "Run now", icon: "play", confirm: "Run now?" }

/** A pool that TrueNAS has. */
async function truenasPool(c: Connection, name: string) {
  const [pools] = await truenasCall(c, [["pool.query", []]])
  if (!arr(pools).some((p) => p.name === name)) throw new ServiceError("That pool doesn't exist.")
}

const ALERT_TONE: Record<string, Tone> = { CRITICAL: "down", ALERT: "down", EMERGENCY: "down", ERROR: "down", WARNING: "warn", NOTICE: "idle", INFO: "idle" }

const truenas: Adapter = {
  async test(c) {
    const [info] = await truenasCall(c, [["system.info", []]])
    const i = obj(info)
    return `TrueNAS ${str(i.version, 60)} (${str(i.hostname, 60)})`
  },
  views: {
    async overview(c): Promise<ServiceData> {
      const [info, pools, alerts] = await truenasCall(c, [
        ["system.info", []],
        ["pool.query", []],
        ["alert.list", []],
      ])
      const i = obj(info)
      const meters: Meter[] = arr(pools).map((p) => {
        const size = num(p.size)
        const used = num(p.allocated)
        return { label: `${str(p.name, 60)}${p.healthy === false || (str(p.status) && str(p.status) !== "ONLINE") ? ` (${str(p.status, 20) || "unhealthy"})` : ""}`, percent: pct(used, size), detail: `${formatBytes(used)} of ${formatBytes(size)}` }
      })
      const items: Item[] = arr(alerts)
        .filter((a) => a.dismissed !== true)
        .slice(0, 20)
        .map((a, n) => ({
          id: str(a.uuid, 64) || String(n),
          title: str(a.formatted, 300).replace(/<[^>]*>/g, "") || str(a.klass, 80),
          tone: ALERT_TONE[str(a.level)] ?? "idle",
          state: str(a.level, 20).toLowerCase().replace(/^./, (x) => x.toUpperCase()),
          when: typeof obj(a.datetime).$date === "number" ? new Date(num(obj(a.datetime).$date)).toISOString() : undefined,
        }))
      const unhealthy = arr(pools).filter((p) => p.healthy === false).length
      return {
        stats: [
          { label: "Pools", value: unhealthy ? `${unhealthy} unhealthy` : `${arr(pools).length} healthy`, tone: unhealthy ? "down" : "ok" },
          { label: "Alerts", value: String(items.length), tone: items.some((x) => x.tone === "down") ? "down" : items.length ? "warn" : "ok" },
          { label: "Up", value: formatDuration(num(i.uptime_seconds)) },
          { label: "Version", value: str(i.version, 40).replace(/^TrueNAS-/, "") },
        ],
        meters,
        items,
        empty: "No alerts.",
      }
    },
    async pools(c): Promise<ServiceData> {
      const [pools] = await truenasCall(c, [["pool.query", []]])
      const items: Item[] = arr(pools).map((p) => {
        const size = num(p.size)
        const used = num(p.allocated)
        const scan = obj(p.scan)
        const scrubbing = str(scan.function) === "SCRUB" && str(scan.state) === "SCANNING"
        const ended = typeof obj(scan.end_time).$date === "number" ? new Date(num(obj(scan.end_time).$date)).toISOString() : undefined
        const ok = p.healthy !== false && (!str(p.status) || str(p.status) === "ONLINE")
        return {
          id: str(p.name, 64),
          title: str(p.name, 64),
          subtitle: `${formatBytes(used)} of ${formatBytes(size)}`,
          tone: scrubbing ? "busy" : ok ? "ok" : "down",
          state: scrubbing ? "Scrubbing" : ok ? "Healthy" : str(p.status, 20) || "Unhealthy",
          progress: scrubbing ? num(scan.percentage) : pct(used, size),
          meta: [ended && !scrubbing ? "last scrub" : "", num(scan.errors) ? `${num(scan.errors)} errors found` : ""].filter(Boolean),
          when: scrubbing ? undefined : ended,
          actions: POOL.test(str(p.name)) ? [...(scrubbing ? [] : [SCRUB]), POOL_SNAPSHOT] : undefined,
        } satisfies Item
      })
      return { items, empty: "No pools." }
    },
    async tasks(c, o): Promise<ServiceData> {
      const [cloud, repl, snaps] = await truenasCall(c, [
        ["cloudsync.query", []],
        ["replication.query", []],
        ["pool.snapshottask.query", []],
      ])
      const date = (v: unknown) => (typeof obj(v).$date === "number" ? new Date(num(obj(v).$date)).toISOString() : undefined)
      const toneOf = (state: string): Tone => (/RUNNING|PENDING|WAITING/.test(state) ? "busy" : /FAIL|ERROR|ABORT/.test(state) ? "down" : /SUCCESS|FINISHED/.test(state) ? "ok" : "idle")
      const label = (state: string) => (state ? state[0] + state.slice(1).toLowerCase() : "Never run")
      const items: Item[] = [
        ...arr(cloud).map((t) => {
          const job = obj(t.job)
          const state = str(job.state, 20)
          return { id: `cloudsync:${num(t.id)}`, title: str(t.description, 120) || `Cloud sync ${num(t.id)}`, subtitle: "Cloud sync", tone: toneOf(state), state: t.enabled === false ? "Disabled" : label(state), when: date(job.time_finished), meta: str(job.error) ? [str(job.error, 160)] : [], actions: /RUNNING/.test(state) ? undefined : [RUN_TASK] } satisfies Item
        }),
        ...arr(repl).map((t) => {
          const st = obj(t.state)
          const state = str(st.state, 20)
          return { id: `replication:${num(t.id)}`, title: str(t.name, 120) || `Replication ${num(t.id)}`, subtitle: "Replication", tone: toneOf(state), state: t.enabled === false ? "Disabled" : label(state), when: date(st.datetime), meta: str(st.error) ? [str(st.error, 160)] : [], actions: /RUNNING/.test(state) ? undefined : [RUN_TASK] } satisfies Item
        }),
        ...arr(snaps).map((t) => {
          const st = obj(t.state)
          const state = str(st.state, 20)
          return { id: `snapshottask:${num(t.id)}`, title: str(t.dataset, 120), subtitle: "Snapshot task", tone: toneOf(state), state: t.enabled === false ? "Disabled" : label(state), when: date(st.datetime), meta: str(st.error) ? [str(st.error, 160)] : [], actions: /RUNNING/.test(state) ? undefined : [RUN_TASK] } satisfies Item
        }),
      ]
      const order: Record<Tone, number> = { down: 0, busy: 1, warn: 1, idle: 2, ok: 3 }
      items.sort((a, b) => order[a.tone!] - order[b.tone!] || a.title.localeCompare(b.title))
      const failed = items.filter((i) => i.tone === "down").length
      return {
        stats: [
          { label: "Tasks", value: String(items.length) },
          { label: "Failed", value: String(failed), tone: failed ? "down" : "ok" },
        ],
        items: items.slice(0, o.limit),
        more: Math.max(0, items.length - o.limit),
        empty: "No cloud sync, replication or snapshot tasks.",
      }
    },
  },
  actions: {
    scrub: {
      views: ["pools"],
      target: true,
      targetPattern: POOL,
      async run(c, target) {
        await truenasPool(c, target!)
        // Threshold 0: scrub now, whenever the last one was.
        await truenasCall(c, [["pool.scrub.run", [target, 0]]])
        return `Scrub of ${target} started.`
      },
    },
    snapshot: {
      views: ["pools"],
      target: true,
      targetPattern: POOL,
      async run(c, target) {
        await truenasPool(c, target!)
        const d = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-")
        const name = `specula-${d}`
        await truenasCall(c, [["pool.snapshot.create", [{ dataset: target, name, recursive: true }]]])
        return `Snapshot ${target}@${name} taken (with all datasets).`
      },
    },
    run: {
      views: ["tasks"],
      target: true,
      targetPattern: /^(cloudsync|replication|snapshottask):\d{1,9}$/,
      async run(c, target) {
        const [kind, id] = target!.split(":")
        const method = kind === "cloudsync" ? "cloudsync.sync" : kind === "replication" ? "replication.run" : "pool.snapshottask.run"
        await truenasCall(c, [[method, [Number(id)]]])
        return "Task started."
      },
    },
  },
}



// --- Docker (through a socket proxy; POST=1 for the power buttons) -------------------------------

const dockerHeaders = (c: Connection): Record<string, string> => (c.username || c.password ? { authorization: basicAuth(c.username, c.password) } : {})

const DOCKER_ACTIONS: Record<string, ActionRef> = {
  start: { id: "start", label: "Start", icon: "play", confirm: "Start?" },
  stop: { id: "stop", label: "Stop", icon: "stop", confirm: "Stop?" },
  restart: { id: "restart", label: "Restart", icon: "rotate", confirm: "Restart?" },
  unpause: { id: "unpause", label: "Unpause", icon: "play", confirm: "Unpause?" },
}

function dockerAction(action: "start" | "stop" | "restart" | "unpause"): ActionDef {
  return {
    views: ["containers"],
    target: true,
    targetPattern: /^[0-9a-f]{12}$/,
    async run(c, target) {
      // Only an existing container, found by its id (never a name the service would interpret).
      const list = arr(await getJson(c, "/containers/json", { headers: dockerHeaders(c), query: { all: "true" } }, "Docker"))
      const x = list.find((x) => str(x.Id, 64).startsWith(target!))
      if (!x || !/^[0-9a-f]{64}$/.test(str(x.Id, 64))) throw new ServiceError("That container no longer exists.")
      const name = (arr<string>(x.Names)[0] ?? "").replace(/^\//, "").slice(0, 80) || target!
      const r = await request(c, `/containers/${str(x.Id, 64)}/${action}`, { method: "POST", headers: dockerHeaders(c), query: action === "stop" || action === "restart" ? { t: 10 } : undefined, timeoutMs: 30_000 })
      if (r.status === 304) return `${name} already ${action === "stop" ? "stopped" : "runs"}.`
      if (r.status === 403 || r.status === 405) throw new ServiceError(`The socket proxy refused it: allow it with ${action === "start" ? "ALLOW_START" : action === "stop" ? "ALLOW_STOP" : action === "restart" ? "ALLOW_RESTARTS" : "ALLOW_UNPAUSE"}=1 on the proxy.`, r.status)
      expectOk(r, "Docker")
      return { start: `Started ${name}.`, stop: `Stopped ${name}.`, restart: `Restarted ${name}.`, unpause: `Unpaused ${name}.` }[action]
    },
  }
}

const docker: Adapter = {
  async test(c) {
    const v = obj(await getJson(c, "/version", { headers: dockerHeaders(c) }, "Docker"))
    if (!str(v.ApiVersion)) throw new ServiceError("That doesn't look like the Docker API.")
    // The proxy must allow the containers list too.
    await getJson(c, "/containers/json", { headers: dockerHeaders(c), query: { limit: 1 } }, "Docker (CONTAINERS=1 on the proxy?)")
    return `Docker ${str(v.Version, 40)}`
  },
  views: {
    async containers(c, o): Promise<ServiceData> {
      const list = arr(await getJson(c, "/containers/json", { headers: dockerHeaders(c), query: { all: "true" } }, "Docker"))
      const order: Record<Tone, number> = { down: 0, warn: 1, busy: 2, ok: 3, idle: 4 }
      const items: Item[] = list
        .map((x) => {
          const state = str(x.State)
          const status = str(x.Status, 80)
          const unhealthy = /\(unhealthy\)/.test(status)
          const tone: Tone = state === "running" ? (unhealthy ? "down" : /health: starting/.test(status) ? "busy" : "ok") : state === "restarting" ? "warn" : state === "dead" ? "down" : state === "paused" ? "warn" : "idle"
          const name = (arr<string>(x.Names)[0] ?? "").replace(/^\//, "")
          return {
            id: str(x.Id, 64).slice(0, 12),
            title: name || str(x.Id, 12),
            subtitle: str(x.Image, 120),
            tone,
            state: unhealthy ? "Unhealthy" : state ? state[0].toUpperCase() + state.slice(1) : "Unknown",
            meta: [status],
            actions:
              state === "running"
                ? [DOCKER_ACTIONS.restart, DOCKER_ACTIONS.stop]
                : state === "paused"
                  ? [DOCKER_ACTIONS.unpause, DOCKER_ACTIONS.stop]
                  : state === "restarting"
                    ? [DOCKER_ACTIONS.stop]
                    : state === "exited" || state === "created"
                      ? [DOCKER_ACTIONS.start]
                      : undefined,
          } satisfies Item
        })
        .sort((a, b) => order[a.tone!] - order[b.tone!] || a.title.localeCompare(b.title))
      const running = list.filter((x) => x.State === "running").length
      const bad = items.filter((i) => i.tone === "down" || i.tone === "warn").length
      return {
        stats: [
          { label: "Running", value: `${running} / ${list.length}` },
          { label: "Problems", value: String(bad), tone: bad ? "down" : "ok" },
        ],
        items: items.slice(0, o.limit),
        more: Math.max(0, items.length - o.limit),
        empty: "No containers.",
      }
    },
  },
  actions: {
    start: dockerAction("start"),
    stop: dockerAction("stop"),
    restart: dockerAction("restart"),
    unpause: dockerAction("unpause"),
  },
}

// --- Traefik (API, read-only) ---------------------------------------------------------------------

const traefikHeaders = (c: Connection): Record<string, string> => (c.username || c.password ? { authorization: basicAuth(c.username, c.password) } : {})

const traefik: Adapter = {
  async test(c) {
    const v = obj(await getJson(c, "/api/version", { headers: traefikHeaders(c) }, "Traefik"))
    if (!str(v.Version)) throw new ServiceError("That doesn't look like Traefik's API.")
    return `Traefik ${str(v.Version, 40)}`
  },
  views: {
    async routers(c, o): Promise<ServiceData> {
      const [overview, routers] = await Promise.all([
        getJson(c, "/api/overview", { headers: traefikHeaders(c) }, "Traefik"),
        getJson(c, "/api/http/routers", { headers: traefikHeaders(c), query: { per_page: 500 } }, "Traefik"),
      ])
      const http = obj(obj(overview).http)
      const r = obj(http.routers)
      const s = obj(http.services)
      const order: Record<string, number> = { down: 0, warn: 1, ok: 2, idle: 3 }
      const items: Item[] = arr(routers)
        .map((x) => {
          const status = str(x.status)
          const errors = arr<string>(x.error)
          const tone: Tone = status === "enabled" ? "ok" : status === "warning" ? "warn" : status === "disabled" ? (errors.length ? "down" : "idle") : "idle"
          return {
            id: str(x.name, 200),
            title: str(x.rule, 300) || str(x.name, 200),
            subtitle: `${str(x.name, 120)} → ${str(x.service, 120)}`,
            tone,
            state: errors.length ? "Error" : status ? status[0].toUpperCase() + status.slice(1) : "Unknown",
            meta: [x.tls ? "TLS" : "", ...arr<string>(x.entryPoints).slice(0, 3), ...errors.slice(0, 1).map((e) => String(e).slice(0, 160))].filter(Boolean),
          } satisfies Item
        })
        .sort((a, b) => order[a.tone!] - order[b.tone!] || a.title.localeCompare(b.title))
      return {
        stats: [
          { label: "Routers", value: String(num(r.total)) },
          { label: "Warnings", value: String(num(r.warnings) + num(s.warnings)), tone: num(r.warnings) + num(s.warnings) ? "warn" : "ok" },
          { label: "Errors", value: String(num(r.errors) + num(s.errors)), tone: num(r.errors) + num(s.errors) ? "down" : "ok" },
          { label: "Services", value: String(num(s.total)) },
        ],
        items: items.slice(0, o.limit),
        more: Math.max(0, items.length - o.limit),
        empty: "No HTTP routers.",
      }
    },
  },
}

export const INFRA_ADAPTERS = { proxmox, truenas, docker, traefik }
