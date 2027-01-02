import { sessionsWith } from '@openagt/sessions/module'
import { claudeCodeAgent } from '@openagt/agent-driver-claude-code'
import { codexAgent } from '@openagt/agent-driver-codex'
import type { DashboardDistribution } from '@openagt/ui/cli'
import DISTRIBUTION from '../distribution.js'
import { readyAgents, scriptedSessions, spawnResume } from './fake-sessions.js'

/**
 * The demo's distribution (`demo.ts`), handed down to its dashboard (`OPENAGENT_DISTRIBUTION`):
 * OpenAgent's own, with sessions' agent providers ready as its scripted sessions need them to be, the sessions scripted, and the
 * sessions it paused for a restart going on as scripted ones (`fake-sessions.ts`). The module of sessions
 * is given, and its package named with it, so the rest of the package (its command, its pages) is the real one.
 */
const DEMO: DashboardDistribution = DISTRIBUTION.map(item =>
  item.package === '@openagt/sessions'
    ? { ...item, module: sessionsWith({ agents: readyAgents([claudeCodeAgent(), codexAgent()]), open: scriptedSessions, spawnResume }) }
    : item,
)

export default DEMO
