import type { NextRequest } from "next/server"
import type { PickOption } from "@/lib/integrations/catalog"
import { canEdit } from "@/lib/server/auth"
import { fail, json } from "@/lib/server/http"
import { ServiceError } from "@/lib/server/integrations/http"
import { pickOptions } from "@/lib/server/integrations/registry"
import { getConnection } from "@/lib/server/secrets"

export const dynamic = "force-dynamic"

// Opening the settings again shortly after shouldn't fetch every entity again.
const cache = new Map<string, { at: number; pending: Promise<PickOption[]> }>()
const TTL = 15_000

/** GET ?connection=&key= — the values the block settings can pick from. The admin only. */
export async function GET(req: NextRequest) {
  if (!(await canEdit(req))) return fail(401, "Sign in to edit")
  const id = req.nextUrl.searchParams.get("connection") ?? ""
  const key = req.nextUrl.searchParams.get("key") ?? ""
  if (!/^[a-z]{1,20}$/.test(key)) return fail(400, "Bad key")
  const conn = await getConnection(id)
  if (!conn) return fail(404, "That connection doesn't exist anymore.")

  const ck = `${conn.id}:${conn.rev}:${key}`
  const now = Date.now()
  for (const [k, v] of cache) if (now - v.at > TTL) cache.delete(k)
  let hit = cache.get(ck)
  if (!hit) {
    hit = { at: now, pending: pickOptions(conn, key) }
    cache.set(ck, hit)
    // A failure isn't kept: the next try asks again.
    hit.pending.catch(() => cache.delete(ck))
  }
  try {
    return json({ options: await hit.pending })
  } catch (err) {
    if (!(err instanceof ServiceError)) console.error("[specula] options", conn.service, key, (err as Error).name, (err as Error).message)
    return fail(err instanceof ServiceError && err.status === 404 ? 404 : 502, err instanceof ServiceError ? err.message : "The request failed.")
  }
}
