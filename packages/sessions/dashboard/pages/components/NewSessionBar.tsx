import { PaneToggles } from './Panes.js'
import { ShowSidebarButton, TopBar } from '@openagt/ui/module/sessions'

// The bar at the top of the "New agent session" page: the page's name, where a session's bar has the
// session's name (SessionActionBar), and at the end of the row the icons of the page's panes (Panes).
// The row is laid out as an agent's top bar is, so the name and the icons are in the same place on
// both pages. The bar names no project, has no menu of the project's (that is the project's name at
// the head of the sidebar's column), and says nothing of the project's checkout.
export function NewSessionBar() {
  return (
    <TopBar>
      <div className="flex h-11 shrink-0 items-center gap-2 overflow-hidden pr-2 pl-4">
        <ShowSidebarButton />
        {/* As a session's name stands in its own bar. */}
        <h1 className="min-w-0 truncate text-sm font-medium">New agent session</h1>
        <div className="grow shrink-0" />
        <PaneToggles />
      </div>
    </TopBar>
  )
}
