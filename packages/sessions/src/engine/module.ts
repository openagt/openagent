import type { CodingAgent } from '@openagt/agent-driver'
import { claudeCodeAgent } from '@openagt/agent-driver-claude-code'
import { codexAgent } from '@openagt/agent-driver-codex'
import { defineModule } from '@openagt/plugins'
import type { UiPlugin } from '@openagt/ui/plugin'
import { inDashboard, type DashboardDeps } from '../in-dashboard/in-dashboard.js'
import type { SessionPlugin } from '../plugin.js'

/** What the module works with; the real ones when absent. */
export interface SessionsDeps extends DashboardDeps {
  /** The coding agents a session can be on, the first the one a session names none: Claude Code and Codex. */
  agents?: readonly CodingAgent[]
  /** How this computer's sessions are opened: a demo scripts their processes. */
  open?: SessionPlugin['sessions']['open']
}

/** sessions, the module (#2394): the coding agents a session can be on, this computer's sessions, and their part of the dashboard (`inDashboard`). A demo scripts them (`deps`). */
export function sessionsWith({ agents = [claudeCodeAgent(), codexAgent()], open, ...dashboard }: SessionsDeps = {}) {
  return defineModule<SessionPlugin & UiPlugin>({ name: 'sessions', for: 'computer', sessions: { agents, ...(open ? { open } : {}) }, ui: inDashboard(dashboard) })
}

const sessions = sessionsWith()

export default sessions
