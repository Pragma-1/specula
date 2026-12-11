import type { NextRequest } from "next/server"
import { canEdit, canView } from "@/lib/server/auth"
import { fail } from "@/lib/server/http"
import { resolveServiceBlock } from "@/lib/server/integrations/block"
import { immichPicture } from "@/lib/server/integrations/home"
import { ServiceError } from "@/lib/server/integrations/http"
import { viewData } from "@/lib/server/integrations/registry"

export const dynamic = "force-dynamic"

/**
 * A picture of a slideshow block, fetched with the block's connection. Only pictures that the
 * block itself shows right now: the key can't be used to fetch anything else.
 */
export async function GET(req: NextRequest) {
  if (!(await canView(req))) return fail(401, "Sign in to view this dashboard")
  const id = req.nextUrl.searchParams.get("id") ?? ""
  if (!/^[\w-]{1,64}$/.test(id)) return fail(400, "Bad picture")
  const r = await resolveServiceBlock(req.nextUrl.searchParams.get("block"))
  if ("error" in r) return fail(404, "Not found")
  const admin = await canEdit(req)
  if (!admin && !r.block.props.allowVisitors) return fail(401, "Sign in to see this.")
  if (r.conn.service !== "immich") return fail(404, "Not found")
  try {
    const data = await viewData(r.conn, r.view.id, r.block.props.limit, r.params)
    if (!data.gallery?.some((p) => p.id === id)) return fail(404, "Not found")
    const pic = await immichPicture(r.conn, id)
    return new Response(new Uint8Array(pic.body), {
      headers: {
        "content-type": pic.type,
        "content-length": String(pic.body.length),
        "cache-control": "private, max-age=600",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cross-origin-resource-policy": "same-origin",
      },
    })
  } catch (err) {
    if (!(err instanceof ServiceError)) console.error("[specula] service image", (err as Error).name, (err as Error).message)
    return fail(502, "The picture isn't available.")
  }
}
