// sessions' UI (#2394): the package's `./dashboard` export. The pages of sessions, a project's "New
// agent session" page and one session's own, with the Overview's box that starts one (`pages/`); and
// everything the dashboard shows of the coding agents: the control under the message box that picks the agent, its model and how hard
// it thinks (and says them in a session); the Overview's card of the agents at work, and its usage card; Settings › Coding agent;
// the coding agents' versions and their updates, in Settings › Updates; the accounts card, on the Overview and the Accounts
// page; what sessions left running on this computer, on the Overview and in a session's Activity
// panel, and a disk almost full, as a notice on the Overview (#2608); the strip on a session its usage limit stopped, with its press to go on; the presses that fix what its `ui.attention` items say (installing an agent, adding an
// account); and where the message box keeps the images and the files a message goes with. Each reads through the
// package's server part, which answers for this computer.
import { Bot } from 'lucide-react'
import { defineUiModule } from '@openagt/ui/module'
import { AccountsCard, OverviewAccounts } from './AccountsCard.js'
import { AgentControl } from './AgentMenu.js'
import { AgentSettings } from './AgentSettings.js'
import { AgentUpdates, agentsUpToDate } from './AgentUpdates.js'
import { AtWork } from './AtWork.js'
import { LeftPart, LeftRunningCard } from './LeftRunning.js'
import { LimitNotice } from './LimitNotice.js'
import { DiskNotice } from './DiskNotice.js'
import { Usage } from './Usage.js'
import { connectFix, installFix } from './setup.js'
import { AGENT_SETTINGS } from '../src/attention-items.js'
import { images } from './images.js'
import { files } from './files.js'
import { SessionPages } from './pages/components/SessionPages.js'
import { OverviewStart } from './pages/components/OverviewStart.js'
import { projectSessions } from './parts/server.js'
import { panesPage, setPaneOpen } from './pages/lib/panes.js'

export default defineUiModule({
  name: 'sessions',
  hooks: {
    'ui.view': [
      { place: 'composer.control', id: 'agent', at: 'agent', View: AgentControl },
      { place: 'chat.part', at: 'notice', id: 'usage-limit', View: LimitNotice },
      { place: 'overview.card', id: 'working', label: 'At work', order: 6, width: '1/2', minWidth: '1/2', View: AtWork },
      { place: 'overview.card', id: 'usage', label: 'Usage', order: 9, width: '1/2', minWidth: '1/3', View: Usage },
      { place: 'overview.card', id: 'left-running', label: 'Left running', order: 7.5, width: '1/2', minWidth: '1/3', everyProject: true, View: LeftRunningCard },
      { place: 'chat.part', at: 'activity', id: 'left-running', order: 10, View: LeftPart },
      { place: 'overview.card', notice: true, id: 'low-disk', View: DiskNotice },
      { place: 'overview.card', id: 'accounts', label: 'Coding agent accounts', order: 44, width: '1/3', minWidth: '1/4', View: OverviewAccounts },
      { place: 'settings.section', id: AGENT_SETTINGS, title: 'Coding agent', icon: Bot, order: 40, View: AgentSettings },
      { place: 'settings.section', in: 'updates', id: 'agents', title: 'Coding agents', upToDate: agentsUpToDate, View: AgentUpdates },
      { place: 'settings.section', in: 'accounts', id: 'accounts', title: 'Coding agent accounts', order: 40, View: () => <AccountsCard /> },
    ],
    'ui.action': [installFix, connectFix],
    'ui.option': [images, files],
    'ui.sessions': {
      Pages: SessionPages,
      OverviewStart,
      start: (projectId, { ownBranch, ...start }) => projectSessions.start(projectId, { ...start, ...(ownBranch ? { options: { 'git-branches': { worksIn: 'branch' } } } : {}) }),
      stop: (projectId, agentId) => projectSessions.stop(projectId, { agentId }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) })),
      openPane: (projectId, agentId, pane) => setPaneOpen(panesPage(projectId, agentId), pane, true),
    },
  },
})
