import type { NextRequest } from "next/server"
import { collectApps, type App } from "@/lib/schema"
import { canEdit, canView } from "@/lib/server/auth"
import { fail } from "@/lib/server/http"
import { checkApp, isFresh, lastStatus, publicStatus, type StatusResult } from "@/lib/server/status"
import { getConfig } from "@/lib/server/store"

export const dynamic = "force-dynamic"

/**
 * Status of the given apps as server-sent events, each `data:` line an object of app id → result.
 * The first event holds what is already known (also slightly older results, so the dots show at
 * once); then every check that was due is sent the moment it is done, so one slow or hung app
 * doesn't hold the others back. The stream ends when all checks are done (at most about 5 s).
 * Only apps that exist in the saved config can be probed, so this endpoint can't be used to make
 * the server request arbitrary URLs.
 */
export async function GET(req: NextRequest) {
  if (!(await canView(req))) return fail(401, "Sign in to view this dashboard")
  const ids = new Set((req.nextUrl.searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, 300))
  const { config } = await getConfig()
  const apps = collectApps(config).filter((a) => ids.has(a.id) && a.statusCheck)
  // Network error details (host names, internal errors) are for the admin; visitors see up/down.
  const admin = await canEdit(req)
  const shown = (r: StatusResult) => (admin ? r : publicStatus(r))

  const known: Record<string, StatusResult> = {}
  const due: App[] = []
  for (const a of apps) {
    const last = lastStatus(a)
    if (last) known[a.id] = shown(last)
    if (!isFresh(a)) due.push(a)
  }

  const encoder = new TextEncoder()
  let open = true
  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: Record<string, StatusResult>) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))
        } catch {
          open = false
        }
      }
      send(known)
      await Promise.all(due.map((a) => checkApp(a).then((r) => send({ [a.id]: shown(r) }))))
      if (open) {
        open = false
        controller.close()
      }
    },
    cancel() {
      // The tab went away; the checks still finish and fill the cache for the next visitor.
      open = false
    },
  })
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      // no-transform: proxies (Cloudflare, nginx) mustn't buffer or compress it into one piece.
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  })
}
