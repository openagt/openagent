import { sessionsWith } from '@openagt/sessions/module'
import { sessionsUiWith } from '@openagt/sessions-ui/module'
import { claudeCodeAgent } from '@openagt/agent-driver-claude-code'
import { codexAgent } from '@openagt/agent-driver-codex'
import type { DashboardDistribution } from '@openagt/ui/cli'
import DISTRIBUTION from '../distribution.js'
import { readyAgents, scriptedSessions, spawnResume } from './fake-runs.js'

/**
 * The demo's distribution (`demo.ts`), handed down to its dashboard (`OPENAGENT_DISTRIBUTION`):
 * OpenAgent's own, with sessions' coding agents ready as its scripted runs need them to be, the runs scripted, and the
 * runs it paused for a restart going on as scripted ones (`fake-runs.ts`). The modules of sessions and
 * sessions-ui are given, and their packages named with them, so the rest of each package (its command,
 * its pages) is the real one.
 */
const DEMO: DashboardDistribution = DISTRIBUTION.map(item =>
  item.package === '@openagt/sessions'
    ? { ...item, module: sessionsWith({ agents: readyAgents([claudeCodeAgent(), codexAgent()]), open: scriptedSessions }) }
    : item.package === '@openagt/sessions-ui'
      ? { ...item, module: sessionsUiWith({ spawnResume }) }
      : item,
)

export default DEMO
