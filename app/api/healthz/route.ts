import { NextResponse } from "next/server"

export const dynamic = "force-dynamic"

/** For the container's health check and uptime monitors: no sign-in, no data, nothing cached. */
export function GET() {
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } })
}
