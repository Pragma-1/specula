import { SERVICES, parseParams, viewOf, type ParamValues, type ViewDef } from "@/lib/integrations/catalog"
import { findBlock, type BlockOf } from "@/lib/schema"
import { fail } from "@/lib/server/http"
import { getConnection, type Connection } from "@/lib/server/secrets"
import { getConfig } from "@/lib/server/store"

type Resolved = { block: BlockOf<"service">; conn: Connection; view: ViewDef; params: ParamValues } | { error: Response }

/** The block, its connection, view and checked settings, or the reason why the block can't show anything. */
export async function resolveServiceBlock(blockId: unknown): Promise<Resolved> {
  if (typeof blockId !== "string" || !/^[\w-]{1,64}$/.test(blockId)) return { error: fail(400, "Bad block") }
  const { config } = await getConfig()
  const block = findBlock(config, blockId)
  if (block?.type !== "service") return { error: fail(404, "Block not found") }
  const conn = block.props.connection ? await getConnection(block.props.connection) : null
  if (!conn) return { error: fail(409, block.props.connection ? "This block's connection was removed. Pick another one in the block's settings." : "Pick a connection in this block's settings.", { setup: true }) }
  if (conn.service !== block.props.service) return { error: fail(409, "The connection belongs to another service now. Pick it again in the block's settings.", { setup: true }) }
  const view = viewOf(conn.service, block.props.view) ?? SERVICES[conn.service].views[0]
  const p = parseParams(view, block.props.params)
  if ("error" in p) return { error: fail(409, p.error, { setup: true }) }
  return { block, conn, view, params: p.values }
}
