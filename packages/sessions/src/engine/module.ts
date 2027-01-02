import { filesDir, imagesDir, skillFilesDir, type AgentProvider } from '@openagt/agent-driver'
import { claudeCodeAgent, claudeUsagePath } from '@openagt/agent-driver-claude-code'
import { codexAgent, driverStateDir } from '@openagt/agent-driver-codex'
import { sessionsHome } from '@openagt/local-data'
import { defineModule } from '@openagt/plugins'
import type { KeptData, UiPlugin } from '@openagt/ui/plugin'
import { accountsPath } from '../accounts/accounts.js'
import { inDashboard, type DashboardDeps } from '../in-dashboard/in-dashboard.js'
import type { SessionPlugin } from '../plugin.js'

/** What the module works with; the real ones when absent. */
export interface SessionsDeps extends DashboardDeps {
  /** The agent providers a session can be on, the first the one a session names none: Claude Code and Codex. */
  agents?: readonly AgentProvider[]
  /** How this computer's sessions are opened: a demo scripts their processes. */
  open?: SessionPlugin['sessions']['open']
}

/** sessions, the module (#2394): the agent providers a session can be on, this computer's sessions, and their part of the dashboard (`inDashboard`). A demo scripts them (`deps`). */
export function sessionsWith({ agents = [claudeCodeAgent(), codexAgent()], open, ...dashboard }: SessionsDeps = {}) {
  return defineModule<SessionPlugin & UiPlugin>({ name: 'sessions', for: 'computer', sessions: { agents, ...(open ? { open } : {}) }, ui: { ...inDashboard(dashboard), uninstall: { keeps } } })
}

/** What sessions keep of the person's on this computer beside their logs: the work of the ones with no project, what was sent to them, and the accounts they run on. */
function keeps(): KeptData[] {
  const { env } = process
  return [
    { path: sessionsHome(env), holds: 'work of sessions without a project, also what was not pushed' },
    { path: imagesDir(env), holds: 'pictures in your messages' },
    { path: filesDir(env), holds: 'files in your messages' },
    { path: skillFilesDir(env), holds: 'files of the skills your messages used' },
    { path: accountsPath('claude', env), holds: 'your Claude accounts' },
    { path: claudeUsagePath(env), holds: 'usage of your Claude accounts' },
    { path: accountsPath('codex', env), holds: 'your Codex accounts' },
    { path: driverStateDir(env), holds: 'sign-ins of the accounts you added' },
  ]
}

const sessions = sessionsWith()

export default sessions
