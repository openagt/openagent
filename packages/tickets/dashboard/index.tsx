// The tickets' module for the dashboard: the package's `./dashboard` export. It adds two pages:
// Tickets, at `/tickets`: every project's backlog, one ticket's own page, and a ticket's plan, with the
// names of its files, for the places that show one (a queue entry reads as the ticket's title, not as
// a file path); and Queue, at `/queue`: the open entries of every project's agent queue, by priority
// section. Two Overview cards: Hot tickets, what agents hold and what is flagged high priority, and AI
// Queue, which lists the entries and starts agents on them. Each ticket by its title in the jump (⌘K);
// "Update tickets", which fixes the onboarding's "Populate the tickets"; and "Add to queue" on the links
// its pages show. It reads both through its server part, exactly what an agent reads with `tickets list`
// and `queue`, and changes them through those commands in each project, as an agent does. What the pages
// compose with the rest of the dashboard — a run started, a claim's holder as a run, a plan's author —
// comes from the dashboard's own services.
import { ListTodo, Ticket } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { TicketsModulePage } from './TicketsModulePage.js'
import { HotTicketsCard } from './HotTicketsCard.js'
import { namesOf, unlistedOf, POPULATE_ACTION, populatedProject, UPDATE_TICKETS_PROMPT } from '../src/module.js'
import { closedTickets, listTickets } from './lib/list.js'
import { ticketsCards } from './prompt-cards.js'
import { ADD_TO_QUEUE } from './queue/add-to-queue.js'
import { queueCards } from './queue/prompt-cards.js'
import { QueueCard } from './queue/QueueCard.js'
import { QueuePage } from './queue/QueuePage.js'

export default defineUiModule({
  name: 'tickets',
  hooks: {
    'ui.view': [
      {
        place: 'app.page',
        id: 'tickets',
        label: 'Tickets',
        icon: Ticket,
        View: TicketsModulePage,
        // What another page's `tickets/<file>` is called: the ticket's title, by the same list the page shows, and a closed one's by its own file.
        names: async (host, projectId, paths) => {
          const listed = await listTickets(host, projectId)
          return 'error' in listed ? {} : namesOf(paths, [...listed.tickets, ...(await closedTickets(host, projectId, unlistedOf(paths, listed.tickets)))])
        },
      },
      { place: 'app.page', id: 'queue', label: 'Queue', icon: ListTodo, View: QueuePage },
      { place: 'overview.card', id: 'hot', label: 'Hot tickets', order: 7, width: '1/3', minWidth: '1/4', View: HotTicketsCard },
      { place: 'overview.card', id: 'queue', label: 'AI Queue', order: 8, width: '2/3', minWidth: '1/2', View: QueueCard },
    ],
    'ui.option': [
      // A session update-tickets, plan-tickets or triage starts opens with what its check found: each issue that changed, the tickets it works on.
      { place: 'chat.promptCards', id: 'automations', cards: ticketsCards },
      // A session work-queue starts opens with the entry it works, as the Queue page names it.
      { place: 'chat.promptCards', id: 'work-queue', cards: queueCards },
      {
        // The jump finds a ticket by its title, and by its file's name: each opens its own page.
        place: 'jump.places',
        id: 'tickets',
        label: 'Tickets',
        list: async (host, projectIds) => {
          const read = await Promise.all(projectIds.map(async projectId => ({ projectId, listed: await listTickets(host, projectId).catch(() => ({ error: 'unread' })) })))
          return read.flatMap(({ projectId, listed }) =>
            'error' in listed ? [] : listed.tickets.map(ticket => ({ name: ticket.title, also: [ticket.file], projectId, opens: { page: 'tickets', path: [ticket.file] }, facts: [{ label: 'In', text: 'Tickets' }] })),
          )
        },
      },
    ],
    'ui.action': [
      ADD_TO_QUEUE,
      {
        // "Populate the tickets", the module's first step of this computer's (`../src/attention.ts`):
        // a run on the update prompt in the project the step names, landed on.
        place: 'attention.fix',
        id: POPULATE_ACTION,
        label: 'Update tickets',
        run: async (host, { item }) => {
          const projectId = populatedProject(item)
          if (projectId === undefined) return { ok: false, error: 'No project to update the tickets of.' }
          const started = await host.startRun(projectId, UPDATE_TICKETS_PROMPT)
          return started.ok ? { ok: true } : started
        },
      },
    ],
  },
})
