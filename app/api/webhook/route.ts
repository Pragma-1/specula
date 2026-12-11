import type { NextRequest } from "next/server"
import { findBlock, type BlockOf } from "@/lib/schema"
import { canEdit } from "@/lib/server/auth"
import { fail, isTrustedMutation, json, readJson, readLimited } from "@/lib/server/http"
import { getHookSecret, setHookSecret } from "@/lib/server/secrets"
import { getConfig } from "@/lib/server/store"

export const dynamic = "force-dynamic"

/** Headers that would break the request or let it pose as something else. */
const RESERVED = /^(host|content-length|content-type|transfer-encoding|connection|keep-alive|upgrade|te|trailer|expect|cookie|proxy-.*)$/i

async function hookBlock(id: unknown): Promise<BlockOf<"webhook"> | null> {
  if (typeof id !== "string") return null
  const { config } = await getConfig()
  const b = findBlock(config, id)
  return b?.type === "webhook" ? b : null
}

/** ?block= — for the settings: is a secret saved? (never the secret itself) */
export async function GET(req: NextRequest) {
  if (!(await canEdit(req))) return fail(401, "Sign in to edit")
  const b = await hookBlock(req.nextUrl.searchParams.get("block"))
  if (!b) return fail(404, "Block not found")
  return json({ hasSecret: !!(await getHookSecret(b.id)) })
}

/**
 * { block, action: "run" } sends the block's request; { block, action: "secret", value } saves
 * (or with null, removes) the secret header value. Only the signed-in admin, same origin.
 */
export async function POST(req: NextRequest) {
  if (!isTrustedMutation(req)) return fail(403, "Request rejected")
  if (!(await canEdit(req))) return fail(401, "Sign in to edit")
  const body = (await readJson<Record<string, unknown>>(req, 8_000)) ?? {}
  const b = await hookBlock(body.block)
  if (!b) return fail(404, "Block not found")

  if (body.action === "secret") {
    const v = body.value
    if (v === null) {
      await setHookSecret(b.id, null)
      return json({ ok: true, hasSecret: false })
    }
    // eslint-disable-next-line no-control-regex
    if (typeof v !== "string" || !v || v.length > 2000 || /[\u0000-\u001f\u007f]/.test(v)) return fail(400, "The secret can't be empty or contain line breaks.")
    await setHookSecret(b.id, v)
    return json({ ok: true, hasSecret: true })
  }
  if (body.action !== "run") return fail(400, "Unknown action")

  const p = b.props
  if (!/^https?:\/\//i.test(p.url)) return fail(400, "This button has no address yet.")
  let url: URL
  try {
    url = new URL(p.url)
  } catch {
    return fail(400, "The address isn't valid.")
  }
  if (url.username || url.password) return fail(400, "Put logins in the secret header, not in the address.")
  const headers: Record<string, string> = { "user-agent": "Specula" }
  const secret = await getHookSecret(b.id)
  if (p.headerName) {
    if (RESERVED.test(p.headerName)) return fail(400, `The header ${p.headerName} can't be used.`)
    if (secret) headers[p.headerName] = secret
  }
  const withBody = p.method !== "GET" && p.body !== ""
  if (withBody) headers["content-type"] = p.contentType
  try {
    // No redirects: the secret header would travel along, and a POST shouldn't turn into a GET.
    const res = await fetch(url, { method: p.method, headers, body: withBody ? p.body : undefined, redirect: "manual", signal: AbortSignal.timeout(15_000) })
    const text = new TextDecoder().decode(await readLimited(res as unknown as { body: AsyncIterable<Uint8Array> | null }, 64 * 1024).catch(() => new Uint8Array()))
    if (res.status >= 300 && res.status < 400) return fail(502, `It answered with a redirect (${res.status}); use the final address.`)
    if (!res.ok) return fail(502, `It answered ${res.status}${res.statusText ? ` ${res.statusText}` : ""}.`)
    // A short plain answer is shown; anything else is just "done".
    const short = text.trim()
    return json({ ok: true, message: short && short.length <= 120 && !/[<{]/.test(short[0]) ? short : "Done." })
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } }
    const why = e.name === "TimeoutError" ? "no answer within 15 seconds" : e.cause?.code === "ENOTFOUND" ? "host not found" : e.cause?.code === "ECONNREFUSED" ? "connection refused" : "the request failed"
    return fail(502, `Couldn't reach it: ${why}.`)
  }
}
