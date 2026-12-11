import type { NextRequest } from "next/server"
import { parseReleaseSource, type ReleaseSource } from "@/lib/integrations/catalog"
import { findBlock } from "@/lib/schema"
import { canView } from "@/lib/server/auth"
import { fail, json } from "@/lib/server/http"
import { getRelease } from "@/lib/server/releases"
import { mapLimit } from "@/lib/server/integrations/types"
import { getConfig } from "@/lib/server/store"

export const dynamic = "force-dynamic"

const MAX = 30

export async function GET(req: NextRequest) {
  if (!(await canView(req))) return fail(401, "Sign in to view this dashboard")
  const { config } = await getConfig()
  const block = findBlock(config, req.nextUrl.searchParams.get("block") ?? "")
  if (block?.type !== "releases") return fail(404, "Block not found")
  const sources: ReleaseSource[] = []
  const seen = new Set<string>()
  for (const line of block.props.sources.split(/\r?\n/)) {
    const src = parseReleaseSource(line)
    if (!src || seen.has(`${src.host}:${src.path.toLowerCase()}`)) continue
    seen.add(`${src.host}:${src.path.toLowerCase()}`)
    sources.push(src)
    if (sources.length >= MAX) break
  }
  const releases = await mapLimit(sources, 6, (src) => getRelease(src, block.props.skipPrereleases))
  releases.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.source.localeCompare(b.source))
  return json({ releases })
}
