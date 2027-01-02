import { agentProviders } from '../agents.js'
import type { AgentLogins } from '@openagt/agent-driver'
import type { PackagePlugins } from '@openagt/plugins'
import { accountsPath } from './accounts.js'
import { addingPath, startAddingProcess } from './adding.js'

// Everything adding, removing and reading the accounts reach for beyond the list itself, in one
// place: the agent providers' own part of their accounts (`AgentProvider.accounts`, the distribution's),
// the files beside the accounts, and the processes a sign-in runs in. The modules that use it take
// it as a value, so a test hands them its own; only this one knows the real ones.

/** What adding, removing and reading the accounts reach for, swapped in tests. */
export interface LoginWiring {
  /** The agent providers' accounts, one for each list. */
  logins: () => Promise<readonly AgentLogins[]>
  /** Where a list's accounts are. */
  path: (list: string) => string
  now: () => number
  /** The environment the agents' own logins are read in. */
  env: NodeJS.ProcessEnv
  /** No browser on this computer: a Linux computer with no display. The person signs in on another device. */
  headless: () => boolean
  /** Where a list's sign-in says how it goes. */
  addingPath: (list: string) => string
  /** Start a list's sign-in, on its own, at `provider` where its accounts hold a login at several: what the sign-in itself runs is `signIn` (`login.ts`). */
  startAdding: (list: string, name: string, provider?: string) => void
  /** This process, as a sign-in says it runs in it. */
  ownPid: () => number
  /** Whether a sign-in's process is still there. */
  isRunning: (pid: number) => boolean
  /** Stop a sign-in's process. */
  stopAdding: (pid: number) => void
}

/** The accounts of the agent providers of `plugins`, one for each list, the first agent's where two name one. */
async function agentLogins(plugins: PackagePlugins): Promise<AgentLogins[]> {
  const logins: AgentLogins[] = []
  for (const agent of await agentProviders(plugins)) if (agent.accounts && !logins.some(one => one.list === agent.accounts!.list)) logins.push(agent.accounts)
  return logins
}

/** The logins of the user `env` is, on the agent providers of `plugins`. */
export function loginWiring(plugins: PackagePlugins, env: NodeJS.ProcessEnv = process.env): LoginWiring {
  return {
    logins: () => agentLogins(plugins),
    path: list => accountsPath(list, env),
    now: Date.now,
    env,
    headless: () => process.platform === 'linux' && !env['DISPLAY'] && !env['WAYLAND_DISPLAY'],
    addingPath: list => addingPath(list, env),
    startAdding: (list, name, provider) => startAddingProcess(list, name, env, provider),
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
