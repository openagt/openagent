import { codingAgents } from '../agents.js'
import type { AgentLogins } from '@openagt/agent-driver'
import type { PackagePlugins, Plugins } from '@openagt/plugins'
import { accountsPath } from './accounts.js'
import { SEVERAL_ACCOUNTS } from './several.js'
import { addingPath, startAddingProcess } from './adding.js'

// Everything adding, removing and reading the accounts reach for beyond the list itself, in one
// place: the coding agents' own part of their accounts (`RunAgent.accounts`, the distribution's),
// the files beside the accounts, and the processes a sign-in runs in. The modules that use it take
// it as a value, so a test hands them its own; only this one knows the real ones.

/** What adding, removing and reading the accounts reach for, swapped in tests. */
export interface LoginWiring {
  /** The coding agents' accounts, one for each list. */
  logins: () => Promise<readonly AgentLogins[]>
  /** Where a list's accounts are. */
  path: (list: string) => string
  /** Whether several accounts per agent are switched on (`SEVERAL_ACCOUNTS`): else each agent has its one account. */
  several: () => Promise<boolean>
  now: () => number
  /** The environment the agents' own logins are read in. */
  env: NodeJS.ProcessEnv
  /** No browser on this computer: a Linux computer with no display. The person signs in on another device. */
  headless: () => boolean
  /** Where a list's sign-in says how it goes. */
  addingPath: (list: string) => string
  /** Start a list's sign-in, on its own: what the sign-in itself runs is `signIn` (`login.ts`). */
  startAdding: (list: string, name: string) => void
  /** This process, as a sign-in says it runs in it. */
  ownPid: () => number
  /** Whether a sign-in's process is still there. */
  isRunning: (pid: number) => boolean
  /** Stop a sign-in's process. */
  stopAdding: (pid: number) => void
}

/** The accounts of the coding agents of `plugins`, one for each list, the first agent's where two name one. */
async function agentLogins(plugins: PackagePlugins): Promise<AgentLogins[]> {
  const logins: AgentLogins[] = []
  for (const agent of await codingAgents(plugins)) if (agent.accounts && !logins.some(one => one.list === agent.accounts!.list)) logins.push(agent.accounts)
  return logins
}

/** The logins of the user `env` is, on the coding agents of `plugins`, as their settings have them. */
export function loginWiring(plugins: PackagePlugins & Pick<Plugins, 'settings'>, env: NodeJS.ProcessEnv = process.env): LoginWiring {
  return {
    logins: () => agentLogins(plugins),
    path: list => accountsPath(list, env),
    several: () => plugins.settings.get(SEVERAL_ACCOUNTS),
    now: Date.now,
    env,
    headless: () => process.platform === 'linux' && !env['DISPLAY'] && !env['WAYLAND_DISPLAY'],
    addingPath: list => addingPath(list, env),
    startAdding: (list, name) => startAddingProcess(list, name, env),
    ownPid: () => process.pid,
    isRunning: pid => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    },
    stopAdding: pid => {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        // Gone already.
      }
    },
  }
}
