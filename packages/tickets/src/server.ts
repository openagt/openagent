import { commandReader } from '@openagt/store-filesystem'
import { nodeGitRunner } from '@openagt/git-branches'
import { read, type RpcHost } from '@openagt/hooks/rpc'
import { nameInTickets, TICKETS_DIR } from './names.js'
import { readShownTicket, readTickets, readTicketsMeta, type ShownTicket, type Ticket, type TicketsMeta } from './tickets.js'

// The tickets' server part (`@openagt/hooks/rpc`): what their pages and their Overview card read,
// cheap enough to poll. They change the tickets through the command, as an agent does.

const reader = (host: RpcHost) => commandReader(host.root, nodeGitRunner())

/** Every open ticket of the project, as its row: what `list` prints. */
export const list = read(async (host): Promise<Ticket[]> => readTickets(TICKETS_DIR, await reader(host)))

/**
 * One ticket, named by its file or its `tickets/<file>` path, with its whole text, its plan and who
 * holds it: what `show` prints; a closed one too, its `closed` set. `null` for a ticket the project
 * does not have: deleted by hand, or a stale link.
 */
export const show = read(async (host, input: { file: string }): Promise<ShownTicket | null> => {
  if (typeof input.file !== 'string') return null
  return readShownTicket(TICKETS_DIR, nameInTickets(input.file) ?? input.file, await reader(host))
})

/** When the tickets last caught up with the issue tracker: what `meta` prints. */
export const meta = read(async (host): Promise<TicketsMeta> => readTicketsMeta(TICKETS_DIR, await reader(host)))

export { queueEntries, queueTaker } from './queue/server.js'
