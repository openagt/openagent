import { ListPlus } from 'lucide-react'
import { rpcClient, type ModuleHost, type UiActionAt } from '@openagt/ui/module'
import { linkPriority } from '../../src/module.js'
import { addToQueue, alreadyQueued } from '../../src/queue/module.js'
import { listTickets } from '../lib/list.js'

const server = (host: ModuleHost) => rpcClient<typeof import('../../src/server.js')>(host)

/**
 * The module's one link action: "Add to queue" on any link a dashboard page shows, in a project
 * the plugin is on in. Each link becomes one `queue add`, the line a queued link is written as
 * (`[text](href)`, or the plain text when it points nowhere): a ticket's, and the ask for its plan,
 * in the section of the ticket's priority. What a link names does not matter otherwise.
 */
export const ADD_TO_QUEUE: UiActionAt<'link.menu'> = {
  place: 'link.menu',
  id: 'add-to-queue',
  label: 'Add to queue',
  busyLabel: 'Adding…',
  doneLabel: 'Queued',
  icon: ListPlus,
  run: async (host, { projectId, links }) => {
    const read = await listTickets(host, projectId)
    if ('error' in read) return { ok: false, error: read.error }
    const toQueue = links.map(link => {
      const priority = linkPriority(link, read.tickets)
      return { ...link, ...(priority !== undefined ? { priority } : {}) }
    })
    return addToQueue({ entries: async () => (await server(host).queueEntries(projectId, {})).map(placed => placed.entry), run: args => host.act(projectId, args, 'queue') }, toQueue)
  },
  // A link an open entry already points at is queued: the button says so in place of offering it again.
  done: async (host, { projectId }) => {
    const entries = (await server(host).queueEntries(projectId, {})).map(placed => placed.entry)
    return link => alreadyQueued(entries, link)
  },
}
