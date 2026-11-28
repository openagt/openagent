import type { UiSidebarProjectProps } from '../module/index.js'
import { ModuleSlot } from './ModulePageView.js'
import { useViewsAt } from './Places.js'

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
