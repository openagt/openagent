import { Empty, Page, useModuleHost, type UiPageProps } from '@openagt/ui/module'
import { DesignsPage } from './DesignsPage.js'
import { DesignPage } from './DesignPage.js'
import { routeOf } from './lib/route.js'

/** The module's one page, `/designs`, routed on what follows: the list, or a design open. */
export function DesignsModulePage({ projects, projectId, path }: UiPageProps) {
  const host = useModuleHost()
  const route = routeOf(projectId, path)
  if (route.view === 'list') return <DesignsPage projects={projects} />
  if (route.view === 'design') return <DesignPage key={`${route.projectId}/${route.session ?? ''}/${route.folder}`} projectId={route.projectId} folder={route.folder} session={route.session} />
  return (
    <Page title="Designs">
      <Empty title="No such design page." action={<button type="button" className="text-sm text-primary hover:underline" onClick={() => host.openPage('designs')}>All designs</button>} />
    </Page>
  )
}
