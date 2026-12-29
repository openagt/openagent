// `@openagt/ui/testing`: the dashboard without its server, for the tests of a distribution
// (`@openagt/dashboard`'s) and of a plugin. Its calls, made in the test's own process as its page makes
// them: the modules are the ones of the distribution handed down to the process (`OPENAGENT_DISTRIBUTION`).
// The app of a test's own modules, what a plugin's function is handed of it, and the host a function of a
// plugin's server part is handed.
import { fakePlugins, memorySettings } from '@openagt/plugins/testing'
import { setDashboardContext } from './dashboard-rpc/context.js'
import { callRpc, RPCS } from './dashboard-rpc/index.js'
import { callModule } from './dashboard-rpc/module-calls.js'
import { registryPreferencesStore } from './registry.js'
import type { AppContext } from './plugin.js'
import type { RpcComputerHost, RpcHost } from './rpc.js'
import type { Sessions } from './sessions.js'

export { createApp } from './app.js'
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

/**
 * The app a module takes part in ({@link AppContext}), for its tests: no project, settings in memory, never
 * aborted, no module that gives anything and no run, unless `given` says otherwise.
 */
export function fakeApp(given: Partial<AppContext> = {}): AppContext {
  return { projects: async () => [], settings: memorySettings(), signal: new AbortController().signal, plugins: fakePlugins(), runs: async () => [], ...given }
}

/**
 * The host a function of a module of the computer's is handed, for its server tests: settings in
 * memory, no project registered, no module that gives anything (no account at a git host), and a list of
 * projects whose changes nobody is told of and that refuses no removal, unless `given` says otherwise.
 */
export function computerRpcHost(given: Partial<RpcComputerHost> = {}): RpcComputerHost {
  return {
    settings: memorySettings(),
    projects: async () => [],
    plugins: fakePlugins(),
    lifecycle: { added: async () => {}, refusal: async () => undefined, removed: async () => ({ removed: [], kept: [], failed: [] }) },
    ...given,
  }
}

/**
 * The host a function of a project's module is handed, for the module's server tests: the project
 * `project` at `/work/project`, settings in memory, and no run, question or account known,
 * every line said and every landing written down refused, and what a press did noted nowhere,
 * unless `given` says how it answers.
 */
export function rpcHost(given: Partial<RpcHost> = {}): RpcHost {
  return {
    ...computerRpcHost(),
    projects: async () => [{ id: 'project', name: 'project', dir: '/work/project' }],
    root: '/work/project',
    project: async () => ({ id: 'project', name: 'project', dir: '/work/project' }),
    runs: async () => [],
    questions: async () => [],
    say: async () => {
      throw new Error('no run of this test takes a line')
    },
    record: async () => {
      throw new Error('no run of this test keeps a record')
    },
    note: async () => {},
    pullRequestsRead: () => {},
    ...given,
  }
}
