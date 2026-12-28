// `@openagt/ui/testing`: the dashboard without its server, for the tests of a distribution
// (`@openagt/dashboard`'s): its calls, made in the test's own process as its page makes them. The
// modules are the ones of the distribution handed down to the process (`OPENAGENT_DISTRIBUTION`).
import { setDashboardContext } from './dashboard-rpc/context.js'
import { callRpc, RPCS } from './dashboard-rpc/index.js'
import { callModule } from './dashboard-rpc/module-calls.js'
import { registryPreferencesStore } from './registry.js'
import type { Sessions } from './sessions.js'

export type { ModuleAgent } from './dashboard/module-agents.js'
export type { AgentMeta, AgentStatus } from './store/index.js'

/** The dashboard's calls, by name: each of the page's own, and `callModule`, a function of a module's server part. */
export type DashboardCalls = typeof RPCS & { callModule: typeof callModule }

/**
 * The dashboard's calls, acting on `sessions`, with the preferences this computer keeps, no update of
 * OpenAgent and nothing said of any project. The dashboard acts through one set of capabilities per
 * process, so each call puts its own back first: a test may hold the calls of several.
 */
export function dashboardCalls(sessions: Sessions): DashboardCalls {
  const context = {
    sessions,
    startedIn: () => undefined,
    preferences: registryPreferencesStore(),
    openAgentUpdate: null,
    projectState: async () => ({ errors: [], notes: [] }),
  }
  const calls = Object.keys(RPCS).map(name => [
    name,
    (...args: unknown[]) => {
      setDashboardContext(context)
      return callRpc(name, args)
    },
  ])
  return {
    ...(Object.fromEntries(calls) as typeof RPCS),
    callModule: (...args) => {
      setDashboardContext(context)
      return callModule(...args)
    },
  }
}
