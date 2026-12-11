import { readLimited } from "@/lib/server/http"

/**
 * Fetches a public text resource (a calendar file, a release list) from an address the admin
 * entered: http(s) only, at most 5 redirects (each again http(s)), 10 s, and a size cap.
 */
export async function fetchText(url: string, accept: string, maxBytes = 5 * 1024 * 1024, headers: Record<string, string> = {}): Promise<string> {
  const signal = AbortSignal.timeout(10_000)
  let target = url
  let res: Response
  for (let hop = 0; ; hop++) {
    if (!/^https?:\/\//i.test(target)) throw new Error("Only http and https addresses work")
    res = await fetch(target, { signal, redirect: "manual", headers: { "user-agent": "Specula", accept, ...headers } })
    const location = res.headers.get("location")
    if (res.status < 300 || res.status >= 400 || !location) break
    await res.body?.cancel().catch(() => {})
    if (hop >= 5) throw new Error("Too many redirects")
    target = new URL(location, target).href
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new Error(`HTTP ${res.status}`)
  }
  if (Number(res.headers.get("content-length") ?? 0) > maxBytes) throw new Error(`Larger than ${Math.round(maxBytes / 1024 / 1024)} MB`)
  const buf = await readLimited(res as unknown as { body: AsyncIterable<Uint8Array> | null }, maxBytes)
  return new TextDecoder().decode(buf)
}

/** A short reason for a failed fetch, without the address. */
export function fetchError(err: unknown): string {
  const e = err as Error & { cause?: { code?: string } }
  if (e.name === "TimeoutError" || e.name === "AbortError") return "no answer within 10 seconds"
  const code = e.cause?.code ?? ""
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "host not found"
  if (code === "ECONNREFUSED") return "connection refused"
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return "certificate not trusted"
  if (/larger than/i.test(e.message)) return "too large"
  return e.message && e.message.length < 120 && !/fetch failed/i.test(e.message) ? e.message : "request failed"
}
