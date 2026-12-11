import type { NextRequest } from "next/server"
import { SERVICES, isServiceId, type CredentialKey } from "@/lib/integrations/catalog"
import { canEdit } from "@/lib/server/auth"
import { fail, isTrustedMutation, json, readJson } from "@/lib/server/http"
import { ServiceError, baseUrl } from "@/lib/server/integrations/http"
import { forgetConnection, testConnection } from "@/lib/server/integrations/registry"
import { getConnection, listConnections, removeConnection, saveConnection, type Connection } from "@/lib/server/secrets"
import { getConfig } from "@/lib/server/store"
import { uid } from "@/lib/utils"

export const dynamic = "force-dynamic"

const MAX_CONNECTIONS = 200
const KEYS: CredentialKey[] = ["apiKey", "username", "password"]

/** Blocks that use each connection, so the settings can say where it's in use. */
async function usage(): Promise<Map<string, number>> {
  const { config } = await getConfig()
  const used = new Map<string, number>()
  for (const b of config.boards) for (const blk of b.blocks) if (blk.type === "service" && blk.props.connection) used.set(blk.props.connection, (used.get(blk.props.connection) ?? 0) + 1)
  return used
}

/** The connections without their secrets: only whether one is saved. */
export async function GET(req: NextRequest) {
  if (!(await canEdit(req))) return fail(401, "Sign in to edit")
  const used = await usage()
  const list = await listConnections()
  return json({
    connections: list.map((c) => ({
      id: c.id,
      service: c.service,
      name: c.name,
      url: c.url,
      insecureTls: c.insecureTls,
      // Usernames and token IDs aren't secret; keys and passwords never leave the server.
      username: c.username,
      hasApiKey: !!c.apiKey,
      hasPassword: !!c.password,
      usedBy: used.get(c.id) ?? 0,
    })),
  })
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")
// Credentials go into HTTP headers: no line breaks or other control characters.
const credential = (v: unknown) => (typeof v === "string" ? v.slice(0, 2000) : "")
const CONTROL = /[\u0000-\u001f\u007f]/

/**
 * { action: "test" | "save", id?, service, name, url, insecureTls, apiKey?, username?, password?, clear?: ["password"] }
 * or { action: "remove", id }. A connection is saved only after its test passed.
 */
export async function POST(req: NextRequest) {
  if (!isTrustedMutation(req)) return fail(403, "Request rejected")
  if (!(await canEdit(req))) return fail(401, "Sign in to edit")
  const body = (await readJson<Record<string, unknown>>(req, 20_000)) ?? {}
  const action = body.action

  if (action === "remove") {
    const existing = await getConnection(text(body.id, 40))
    if (!existing) return fail(404, "Connection not found")
    await forgetConnection(existing).catch(() => {})
    await removeConnection(existing.id)
    return json({ ok: true })
  }
  if (action !== "test" && action !== "save") return fail(400, "Unknown action")

  const service = body.service
  if (!isServiceId(service)) return fail(400, "Unknown service")
  const def = SERVICES[service]
  const id = text(body.id, 40)
  const existing = id ? await getConnection(id) : null
  if (id && !existing) return fail(404, "Connection not found")
  if (existing && existing.service !== service) return fail(400, "A connection can't change its service. Add a new one instead.")
  if (!existing && action === "save" && (await listConnections()).length >= MAX_CONNECTIONS) return fail(400, `At most ${MAX_CONNECTIONS} connections.`)

  const url = text(body.url, 2048)
  let origin: string
  try {
    origin = baseUrl({ url }).origin
  } catch (err) {
    return fail(400, err instanceof ServiceError ? err.message : "The address isn't valid.")
  }
  if (def.httpsOnly && !url.toLowerCase().startsWith("https://")) return fail(400, `${def.name} needs an https:// address: it revokes a key that is sent unencrypted.`)

  // Stored secrets are reused only for the same host: otherwise changing the address would send
  // them to wherever the new address points, without anyone typing them in.
  const sameHost = !!existing && (() => {
    try {
      return baseUrl(existing).origin === origin
    } catch {
      return false
    }
  })()
  const clear = new Set(Array.isArray(body.clear) ? body.clear.filter((k): k is string => typeof k === "string") : [])
  const values: Record<CredentialKey, string> = { apiKey: "", username: "", password: "" }
  for (const k of KEYS) {
    const field = def.fields.find((f) => f.key === k)
    if (!field) continue
    const typed = field.secret ? credential(body[k]) : text(body[k], 500)
    if (CONTROL.test(typed)) return fail(400, `${field.label} contains characters that can't be sent.`)
    if (typed) values[k] = typed
    else if (field.secret && existing && !clear.has(k)) {
      if (existing[k] && !sameHost) return fail(400, `The address now points to another host: enter the ${field.label.toLowerCase()} again.`)
      values[k] = existing[k]
    }
    if (!values[k] && !field.optional) return fail(400, `Enter the ${field.label.toLowerCase()}.`)
  }

  const conn: Connection = {
    id: existing?.id ?? uid(16),
    service,
    name: text(body.name, 60) || def.name,
    url,
    insecureTls: body.insecureTls === true,
    ...values,
    rev: Date.now(),
  }

  // Saving replaces the old settings: end the old session first (Pi-hole has few to give).
  if (existing && action === "save") await forgetConnection(existing).catch(() => {})
  let detail: string
  try {
    detail = await testConnection(conn)
  } catch (err) {
    if (err instanceof ServiceError) return fail(400, err.message)
    console.error("[specula] connection test", service, (err as Error).name)
    return fail(400, "The test failed.")
  }
  if (action === "test") return json({ ok: true, detail })

  await saveConnection(conn)
  return json({ ok: true, id: conn.id, detail })
}
