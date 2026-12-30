import { codingAgents } from '../agents.js'
import type { AgentAccount, AgentLogins } from '@openagt/agent-driver'
import type { PackagePlugins } from '@openagt/plugins'
import type { TeamCaller } from '@openagt/team'
import { accountsPath } from './accounts.js'
import { accountsOf, sessionAccounts } from './given.js'

// Everything reading the accounts reaches for beyond the list itself, in one place: the coding agents'
// own part of their accounts (`RunAgent.accounts`, the distribution's), the accounts sessions take (a
// plugin's, `SessionAccounts`), and the files they are in. The modules that use it take it as a value,
// so a test hands them its own; only this one knows the real ones.

/** What reading the accounts reaches for, swapped in tests. */
export interface LoginWiring {
  /** The coding agents' accounts, one for each list. */
  logins: () => Promise<readonly AgentLogins[]>
  /** The accounts of a list that `caller`'s sessions may take, in the order they try them ({@link accountsOf}). */
  accounts: (list: string, caller: TeamCaller | undefined) => Promise<AgentAccount[]>
  /** Where a list's accounts are. */
  path: (list: string) => string
  now: () => number
  /** The environment the agents' own logins are read in. */
  env: NodeJS.ProcessEnv
}

/** The accounts of the coding agents of `plugins`, one for each list, the first agent's where two name one. */
export async function agentLogins(plugins: PackagePlugins): Promise<AgentLogins[]> {
  const logins: AgentLogins[] = []
  for (const agent of await codingAgents(plugins)) if (agent.accounts && !logins.some(one => one.list === agent.accounts!.list)) logins.push(agent.accounts)
  return logins
}

/** The logins of the user `env` is, on the coding agents of `plugins`. */
export function loginWiring(plugins: PackagePlugins, env: NodeJS.ProcessEnv = process.env): LoginWiring {
  return {
    logins: () => agentLogins(plugins),
    accounts: async (list, caller) => accountsOf(await sessionAccounts(plugins), list, caller, env),
    path: list => accountsPath(list, env),
    now: Date.now,
    env,
  }
}
