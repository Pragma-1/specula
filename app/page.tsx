import { cookies } from "next/headers"
import { Dashboard } from "@/components/dashboard/dashboard"
import { Locked } from "@/components/dashboard/locked"
import { SESSION_COOKIE, getAuthState } from "@/lib/server/auth"
import { pruneSecrets } from "@/lib/server/secrets"
import { getConfig } from "@/lib/server/store"
import { lastStatus, publicStatus, type StatusResult } from "@/lib/server/status"
import { collectApps } from "@/lib/schema"
import { LOCALE_COOKIE, parseLocaleCookie } from "@/lib/locale-context"
import { buildId } from "@/lib/server/build"
import { forVisitors } from "@/lib/server/redact"

export const dynamic = "force-dynamic"

export default async function Page({ searchParams }: { searchParams: Promise<{ board?: string }> }) {
  const [{ config, rev }, cookieStore, params] = await Promise.all([getConfig(), cookies(), searchParams])
  const auth = await getAuthState(cookieStore.get(SESSION_COOKIE)?.value)
  // Forget credentials of music blocks that were deleted (kept until the next page load so "Undo" still works).
  void pruneSecrets(new Set(config.boards.flatMap((b) => b.blocks.map((blk) => blk.id)))).catch(() => {})

  if (config.settings.requireLoginToView && !auth.authenticated) {
    return <Locked title={config.settings.title} />
  }
  const locale = parseLocaleCookie(cookieStore.get(LOCALE_COOKIE)?.value)
  // What the server already knows (no check is started here): the dots show on the first paint,
  // and the page's own status request then brings what's newer. Visitors get up/down only.
  const status: Record<string, StatusResult> = {}
  for (const app of collectApps(config)) {
    const r = app.statusCheck ? lastStatus(app) : undefined
    if (r) status[app.id] = auth.authenticated ? r : publicStatus(r)
  }
  return <Dashboard config={auth.authenticated ? config : forVisitors(config)} rev={rev} auth={auth} boardId={params.board} locale={locale} build={buildId()} status={status} />
}
