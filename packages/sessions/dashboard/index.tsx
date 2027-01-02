// sessions' UI (#2394): the package's `./dashboard` export. The pages of sessions, a project's "New
// agent session" page and one session's own, with the Overview's box that starts one (`pages/`); and
// everything the dashboard shows of the agent providers: the control under the message box that picks the agent, its model and how hard
// it thinks (and says them in a session); the Overview's card of the agents at work; Settings › Sessions;
// the agent providers' versions and their updates, in Settings › Updates; the accounts, on the Accounts page and, with what to do about the
// week, in the Overview's Usage card; what sessions left running on this computer, on the Overview and in a session's Activity
// panel, and a disk almost full, as a notice on the Overview (#2608); the presses that fix what its `ui.attention` items say (installing an agent, adding an
// account). Each reads through the
// package's server part, which answers for this computer.
import { MessagesSquare } from 'lucide-react'
import { CARD_ORDER, defineUiModule } from '@openagt/ui/module'
import { AccountsCard, UsageCard } from './AccountsCard.js'
import { AgentControl } from './AgentMenu.js'
import { AgentUpdates, agentsUpToDate } from './AgentUpdates.js'
import { AtWork } from './AtWork.js'
import { LeftPart, LeftRunningCard } from './LeftRunning.js'
import { DiskNotice } from './DiskNotice.js'
import { SessionsSettings } from './SessionsSettings.js'
import { connectFix, installFix } from './setup.js'
import { SESSIONS_SETTINGS } from '../src/in-dashboard/attention-items.js'
import { SessionPages } from './pages/components/SessionPages.js'
import { OverviewStart } from './pages/components/OverviewStart.js'
import { projectSessions } from './parts/server.js'
import { panesPage, setPaneOpen } from './pages/lib/panes.js'

export default defineUiModule({
  name: 'sessions',
  hooks: {
    'ui.view': [
      { place: 'composer.control', id: 'agent', at: 'agent', View: AgentControl },
      { place: 'overview.card', id: 'working', label: 'At work', order: CARD_ORDER.HOURLY, width: '1', minWidth: '1/2', View: AtWork },
      { place: 'overview.card', id: 'left-running', label: 'Left running', order: CARD_ORDER.HOURLY + 10, width: '1', minWidth: '1/3', showProjectsWithPluginOff: true, View: LeftRunningCard },
      { place: 'chat.part', at: 'activity', id: 'left-running', order: 10, View: LeftPart },
      { place: 'overview.card', notice: true, id: 'low-disk', View: DiskNotice },
      { place: 'overview.card', id: 'accounts', label: 'Usage', order: CARD_ORDER.DAILY, width: '1/2', minWidth: '1/3', View: UsageCard },
      { place: 'settings.section', id: SESSIONS_SETTINGS, title: 'Sessions', icon: MessagesSquare, order: 40, View: SessionsSettings },
      { place: 'settings.section', in: 'updates', id: 'agents', title: 'Agent providers', upToDate: agentsUpToDate, View: AgentUpdates },
      { place: 'settings.section', in: 'accounts', id: 'accounts', title: 'Agent provider accounts', order: 40, View: () => <AccountsCard /> },
    ],
    'ui.action': [installFix, connectFix],
    'ui.sessions': {
      Pages: SessionPages,
      OverviewStart,
      start: (projectId, { ownBranch, ...start }) => projectSessions.start(projectId, { ...start, ...(ownBranch ? { options: { 'git-branches': { worksIn: 'branch' } } } : {}) }),
      stop: (projectId, sessionId) => projectSessions.stop(projectId, { sessionId }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) })),
      openPane: (projectId, sessionId, pane) => setPaneOpen(panesPage(projectId, sessionId), pane, true),
    },
  },
})
