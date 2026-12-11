import type { Release, ReleaseSource } from "@/lib/integrations/catalog"
import { fetchError, fetchText } from "@/lib/server/fetch-text"

/**
 * The newest release of a project, from four fixed hosts only (GitHub, GitLab, Codeberg,
 * Docker Hub): the addresses are built here, never taken from the block. One fetch per
 * project and hour, shared by everyone; a failure is retried after 10 minutes.
 */

const HOUR = 3_600_000
const g = globalThis as unknown as { __speculaReleases?: Map<string, { at: number; ttl: number; value: Promise<Release> }> }
const cache = (g.__speculaReleases ??= new Map())

type J = Record<string, unknown>
const s = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "")
const list = (v: unknown): J[] => (Array.isArray(v) ? (v as J[]) : [])
const date = (v: unknown) => {
  const t = Date.parse(s(v, 40))
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined
}
const within = (url: string, prefix: string, fallback: string) => (url.startsWith(prefix) && !/[\s"'<>]/.test(url) ? url : fallback)

async function getJson(url: string): Promise<unknown> {
  const text = await fetchText(url, "application/json", 2 * 1024 * 1024, url.startsWith("https://api.github.com/") ? { "x-github-api-version": "2022-11-28" } : {})
  try {
    return JSON.parse(text)
  } catch {
    throw new Error("unexpected answer")
  }
}

const SKIP_TAGS = /^(latest|edge|nightly|dev|develop|main|master|beta|rc|testing|unstable)$/i

async function fetchRelease(src: ReleaseSource, skipPre: boolean): Promise<Omit<Release, "source">> {
  const p = src.path
  switch (src.host) {
    case "github": {
      const web = `https://github.com/${p}`
      const rel = list(await getJson(`https://api.github.com/repos/${p}/releases?per_page=15`)).filter((r) => !r.draft && !(skipPre && r.prerelease))
      if (rel[0]) return { host: "github", version: s(rel[0].tag_name, 80) || s(rel[0].name, 80), date: date(rel[0].published_at), url: within(s(rel[0].html_url, 500), `${web}/`, `${web}/releases`), prerelease: rel[0].prerelease === true }
      // Projects that only tag.
      const tags = list(await getJson(`https://api.github.com/repos/${p}/tags?per_page=1`))
      if (tags[0]) return { host: "github", version: s(tags[0].name, 80), url: `${web}/tags` }
      return { host: "github", version: "", url: web, error: "no releases yet" }
    }
    case "gitlab": {
      const web = `https://gitlab.com/${p}`
      const rel = list(await getJson(`https://gitlab.com/api/v4/projects/${encodeURIComponent(p)}/releases?per_page=15`)).filter((r) => r.upcoming_release !== true)
      if (!rel[0]) return { host: "gitlab", version: "", url: web, error: "no releases yet" }
      return { host: "gitlab", version: s(rel[0].tag_name, 80), date: date(rel[0].released_at), url: within(s((rel[0]._links as J | undefined)?.self, 500), `${web}/`, `${web}/-/releases`) }
    }
    case "codeberg": {
      const web = `https://codeberg.org/${p}`
      const rel = list(await getJson(`https://codeberg.org/api/v1/repos/${p}/releases?limit=15`)).filter((r) => !r.draft && !(skipPre && r.prerelease))
      if (!rel[0]) return { host: "codeberg", version: "", url: web, error: "no releases yet" }
      return { host: "codeberg", version: s(rel[0].tag_name, 80), date: date(rel[0].published_at), url: within(s(rel[0].html_url, 500), `${web}/`, `${web}/releases`), prerelease: rel[0].prerelease === true }
    }
    case "docker": {
      const web = p.startsWith("library/") ? `https://hub.docker.com/_/${p.slice(8)}` : `https://hub.docker.com/r/${p}`
      const tags = list((await getJson(`https://hub.docker.com/v2/repositories/${p}/tags?page_size=25&ordering=last_updated`) as J).results)
      const tag = tags.find((t) => !SKIP_TAGS.test(s(t.name)) && /\d/.test(s(t.name))) ?? tags[0]
      if (!tag) return { host: "docker", version: "", url: web, error: "no tags" }
      return { host: "docker", version: s(tag.name, 80), date: date(tag.last_updated ?? tag.tag_last_pushed), url: `${web}/tags` }
    }
  }
}

export function getRelease(src: ReleaseSource, skipPre: boolean): Promise<Release> {
  const key = `${src.host}:${src.path.toLowerCase()}:${skipPre}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value
  const source = `${src.host}:${src.path}`
  const entry = {
    at: Date.now(),
    ttl: HOUR,
    value: fetchRelease(src, skipPre)
      .then((r) => ({ ...r, source }))
      .catch((err): Release => {
        entry.ttl = 10 * 60_000
        const msg = fetchError(err)
        return { source, host: src.host, version: "", url: "", error: msg === "HTTP 404" ? "not found" : msg === "HTTP 403" || msg === "HTTP 429" ? "rate limited, retrying later" : msg }
      }),
  }
  cache.set(key, entry)
  if (cache.size > 500) for (const [k, v] of cache) if (Date.now() - v.at > v.ttl) cache.delete(k)
  return entry.value
}
