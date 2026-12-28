import { sessionsWith } from '@openagt/sessions/module'
import { claudeCodeAgent } from '@openagt/agent-driver-claude-code'
import { codexAgent } from '@openagt/agent-driver-codex'
import type { DashboardDistribution } from '../distribution-packages.js'
import { readyAgents, spawnResume } from './fake-runs.js'
import { DASHBOARD_PACKAGES } from '../test-distribution.js'

/**
 * The demo's distribution (`demo.ts`), handed down to its dashboard (`OPENAGENT_DISTRIBUTION`):
 * `@openagt/dashboard`'s packages, with sessions' coding agents ready as its scripted runs need
 * them to be, and the runs it paused for a restart going on as scripted ones (`fake-runs.ts`).
 * sessions' module is given, and its package named with it, so the rest of the package (its
 * accounts card and command) is the real one.
 */
const DEMO: DashboardDistribution = [
  ...DASHBOARD_PACKAGES,
  { package: '@openagt/sessions', for: 'computer', module: sessionsWith({ agents: readyAgents([claudeCodeAgent(), codexAgent()]), spawnResume }) },
]

export default DEMO
