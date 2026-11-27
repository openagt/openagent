import type { UiSidebarProjectProps } from '../module/index.js'
import type { ProjectSummary } from '../../src/index.js'
import { cn } from '../lib/utils.js'
import { ModuleSlot } from './ModulePageView.js'
import { useViewsAt } from './Places.js'

/** A project's state as a dot: red when a module says something is wrong there (#1500); not for what one press brings up, a folder behind main. */
export function ProjectDot({ project }: { project: ProjectSummary }) {
  return <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', project.errors?.some(e => !e.fixed) ? 'bg-danger' : 'bg-primary')} />
}

// The projects' rail's "Add a project" (ProjectRail): the press a module draws there
// (`sidebar.project`, the projects module's: the launcher's picker of the repos that could be a
// project). None drawn, none shown.
export function SidebarProject(props: UiSidebarProjectProps) {
  const [view] = useViewsAt('sidebar.project', undefined)
  if (!view) return null
  const View = view.View
  return (
    <ModuleSlot package={view.package} label="project select">
      <View {...props} />
    </ModuleSlot>
  )
}
