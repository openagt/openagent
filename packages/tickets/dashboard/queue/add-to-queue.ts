import { rpcClient, type ModuleHost, type UiActionResult } from '@openagt/ui/module'
import { linkPriority, type TicketAsLink } from '../../src/module.js'
import { addToQueue, alreadyQueued } from '../../src/queue/module.js'
import { listTickets } from '../lib/list.js'

const entriesOf = async (host: ModuleHost, projectId: string): Promise<string[]> =>
  (await rpcClient<typeof import('../../src/server.js')>(host).queueEntries(projectId, {})).map(placed => placed.entry)

/**
 * Put `links` on the project's queue. Each becomes one `queue add`, the line a queued link is written
 * as (`[text](href)`, or the plain text when it points nowhere): a ticket's, and the ask for its plan,
 * in the section of the ticket's priority. What a link names does not matter otherwise.
 */
export async function queueLinks(host: ModuleHost, { projectId, links }: { projectId: string; links: readonly TicketAsLink[] }): Promise<UiActionResult> {
  const read = await listTickets(host, projectId)
  if ('error' in read) return { ok: false, error: read.error }
  const toQueue = links.map(link => {
    const priority = linkPriority(link, read.tickets)
    return { ...link, ...(priority !== undefined ? { priority } : {}) }
  })
  return addToQueue({ entries: () => entriesOf(host, projectId), run: args => host.act(projectId, args, 'queue') }, toQueue)
}

/** Whether a link is on the project's queue already, an open entry pointing at it: its press says so in place of offering it again. */
export async function queuedLinks(host: ModuleHost, projectId: string): Promise<(link: TicketAsLink) => boolean> {
  const entries = await entriesOf(host, projectId)
  return link => alreadyQueued(entries, link)
}
