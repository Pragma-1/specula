import type { DashboardConfig } from "@/lib/schema"

/**
 * The config as visitors may see it. Addresses that can carry a secret (a private iCal link, a feed
 * with a token, a webhook) stay on the server: the blocks fetch through it anyway. They become
 * placeholders on the same list positions, so the page still knows how many there are.
 */
export const HIDDEN = "https://hidden.invalid/"

export function forVisitors(config: DashboardConfig): DashboardConfig {
  const copy = structuredClone(config)
  for (const board of copy.boards)
    for (const b of board.blocks) {
      if (b.type === "calendar") b.props.feeds = b.props.feeds.map((_, i) => `${HIDDEN}${i}`)
      else if (b.type === "rss") b.props.feeds = b.props.feeds.map((f, i) => (f ? `${HIDDEN}${i}` : ""))
      else if (b.type === "webhook") {
        b.props.url = b.props.url ? `${HIDDEN}0` : ""
        b.props.body = ""
        b.props.headerName = ""
      }
    }
  return copy
}

/** A config that still holds placeholders came from a visitor's copy: saving it would lose the real addresses. */
export function hasPlaceholders(input: unknown): boolean {
  return JSON.stringify(input ?? null).includes(HIDDEN)
}
