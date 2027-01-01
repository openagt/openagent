import { useModuleHost, type UiPageProps } from '@openagt/ui/module'
import { routeOf } from '../src/module.js'
import { TicketsPage } from './TicketsPage.js'
import { TicketDetailPage } from './TicketDetailPage.js'
import { TicketPlanPage } from './TicketPlanPage.js'
import { NewTicketPage } from './NewTicketPage.js'
import { TicketPageShell, TicketPageNote } from './TicketPageShell.js'

/**
 * The module's one page, `/tickets`, routed on what follows: nothing is the list of the tickets
 * (every project's, or the picked one's); a ticket's filename in a project
 * (`/<project>/tickets/<file>`, where the dashboard sends a link to `tickets/<file>` in that
 * project) is that ticket's page; `plan` after it is its plan; `new` is a ticket written by hand.
 * Anything else says so, with the way back.
 */
export function TicketsModulePage({ projects, projectId, path }: UiPageProps) {
  const route = routeOf(projectId, path)
  if (route.view === 'list') return <TicketsPage projects={projects} />
  if (route.view === 'new') return <NewTicketPage projectId={route.projectId} />
  // A page of its own per ticket: an edit form open on one never goes on to the next, whose text it would write over.
  if (route.view === 'ticket') return <TicketDetailPage key={`${route.projectId}/${route.file}`} projectId={route.projectId} slug={route.file} />
  if (route.view === 'plan') return <TicketPlanPage projectId={route.projectId} slug={route.file} />
  return <UnknownPage />
}

function UnknownPage() {
  const host = useModuleHost()
  return (
    <TicketPageShell onBack={() => host.openPage('tickets')}>
      <TicketPageNote>No such ticket page.</TicketPageNote>
    </TicketPageShell>
  )
}
