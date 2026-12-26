// The logs' module for the dashboard: the package's `./dashboard` export. It draws the sessions: the
// sidebar's list of them (Pinned and the Log), and one page, Logs, the same sessions with more said of
// each, both read by this module (`sessions.ts`), as the ones the search (⌘K) finds are. And one
// Overview card, Contributors, of who starts sessions or commits in the projects shown (on the
// Overview of all, in every project, whether it has this package or not).
import { ScrollText } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { ContributorsCard } from './ContributorsCard.js'
import { LogsPage } from './LogsPage.js'
import { SidebarLog } from './SidebarLog.js'
import { sessionsToFind } from './sessions.js'

export default defineUiModule({
  name: 'logs',
  hooks: {
    'ui.view': [
      { place: 'app.sidebar', id: 'sessions', View: SidebarLog },
      { place: 'app.page', id: 'logs', label: 'Logs', icon: ScrollText, View: LogsPage },
      { place: 'overview.card', id: 'contributors', label: 'Contributors', order: 45, width: '1/3', minWidth: '1/4', everyProject: true, View: ContributorsCard },
    ],
    'ui.option': [{ place: 'jump.places', id: 'sessions', label: 'Sessions', list: sessionsToFind }],
  },
})
