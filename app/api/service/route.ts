import type { NextRequest } from "next/server"
import { SERVICES, type ActionRef, type Item, type ServiceData } from "@/lib/integrations/catalog"
import { canEdit, canView } from "@/lib/server/auth"
import { fail, isTrustedMutation, json, readJson } from "@/lib/server/http"
import { ServiceError } from "@/lib/server/integrations/http"
import { runAction, viewData } from "@/lib/server/integrations/registry"
import { resolveServiceBlock as resolve } from "@/lib/server/integrations/block"

export const dynamic = "force-dynamic"

const httpsOnly = (v: unknown) => (typeof v === "string" && /^https:\/\/[^\s"'<>]+$/.test(v) && v.length <= 1000 ? v : undefined)
const clampPct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : undefined)

/** Last line of defence on what leaves: bounded sizes, https images, and actions only for the admin. */
function shape(d: ServiceData, admin: boolean): ServiceData {
  const actions = (a?: ActionRef[]) => (admin && a?.length ? a.slice(0, 6) : undefined)
  return {
    gallery: d.gallery
      ?.filter((p) => /^[\w-]{1,64}$/.test(p.id))
      .slice(0, 50)
      .map((p) => ({ id: p.id, caption: p.caption?.slice(0, 200) })),
    stats: d.stats?.slice(0, 8),
    meters: d.meters?.slice(0, 40).map((m) => ({ ...m, percent: clampPct(m.percent) ?? 0 })),
    items: d.items?.slice(0, 50).map(
      (i): Item => ({ ...i, image: httpsOnly(i.image), progress: clampPct(i.progress), meta: i.meta?.slice(0, 6), actions: actions(i.actions) }),
    ),
    more: d.more && d.more > 0 ? d.more : undefined,
    empty: d.empty,
    actions: actions(d.actions),
  }
}

export async function GET(req: NextRequest) {
  if (!(await canView(req))) return fail(401, "Sign in to view this dashboard")
  const r = await resolve(req.nextUrl.searchParams.get("block"))
  const admin = await canEdit(req)
  if ("error" in r) return admin ? r.error : fail(409, "This block isn't set up yet.")
  if (!admin && (!r.block.props.allowVisitors || r.view.adminOnly)) return fail(401, "Sign in to see this.", { signIn: true })
  try {
    const data = await viewData(r.conn, r.view.id, r.block.props.limit, r.params)
    return json({ data: shape(data, admin), interval: r.view.interval })
  } catch (err) {
    if (!(err instanceof ServiceError)) console.error("[specula] service", r.conn.service, r.view.id, (err as Error).name, (err as Error).message)
    // Visitors don't learn addresses or reasons; the admin needs them to fix it.
    const message = admin ? (err instanceof ServiceError ? err.message : "The request failed.") : `${SERVICES[r.conn.service].name} isn't answering right now.`
    return fail(502, message, { interval: r.view.interval })
  }
}

/** { block, action, target? } — only the admin, only the actions of the block's view. */
export async function POST(req: NextRequest) {
  if (!isTrustedMutation(req)) return fail(403, "Request rejected")
  if (!(await canEdit(req))) return fail(401, "Sign in to edit")
  const body = (await readJson<Record<string, unknown>>(req, 4_000)) ?? {}
  const r = await resolve(body.block)
  if ("error" in r) return r.error
  const action = typeof body.action === "string" ? body.action.slice(0, 40) : ""
  const target = typeof body.target === "string" ? body.target.slice(0, 200) : undefined
  try {
    const message = await runAction(r.conn, r.view.id, action, target, { limit: r.block.props.limit, params: r.params }, body.value)
    const data = await viewData(r.conn, r.view.id, r.block.props.limit, r.params).catch(() => null)
    return json({ ok: true, message, data: data ? shape(data, true) : undefined })
  } catch (err) {
    if (!(err instanceof ServiceError)) console.error("[specula] service action", r.conn.service, action, (err as Error).name, (err as Error).message)
    return fail(err instanceof ServiceError ? 400 : 500, err instanceof ServiceError ? err.message : "The action failed.")
  }
}
