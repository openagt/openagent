import type { AgentAccount } from '@openagt/agent-driver'
import type { PackagePlugins, RunPlugins } from '@openagt/plugins'
import { ownsIt, type TeamCaller } from '@openagt/team'
import type { SessionAccounts, SessionPlugin } from '../plugin.js'
import { accountsPath, readAccounts } from './accounts.js'

// The accounts sessions take, as a plugin gives them (`SessionAccounts`, account-rotation's, #2930): with none, each
// coding agent's own login alone, which is its owners' on a machine shared by a team.

/**
 * What gives sessions the accounts beside each coding agent's own login: the first module on that gives some; none, and
 * sessions are on their agents' own logins. A run's `options` leave out the plugins its session goes without.
 */
export async function sessionAccounts(plugins: Pick<PackagePlugins, 'on'>, options?: RunPlugins): Promise<SessionAccounts | undefined> {
  return (await plugins.on<SessionPlugin>(undefined, options)).map(module => module.sessions?.accounts).find(given => given !== undefined)
}

/**
 * The accounts of the coding agent's list `list` that sessions for `caller` may take, in the order they try them: those
 * `given` says, else the agent's own login alone. That one is the owners' on a machine shared by a team: a teammate's
 * sessions have none then.
 */
export function accountsOf(given: SessionAccounts | undefined, list: string, caller?: TeamCaller, env: NodeJS.ProcessEnv = process.env): AgentAccount[] {
  if (given) return given.of(list, caller, env)
  return readAccounts(accountsPath(list, env)).filter(account => account.login === undefined && ownsIt(caller, account))
}
