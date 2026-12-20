import { PERSON_INFO, sameLogin } from '@openagt/hooks'
import type { RpcComputerHost } from '@openagt/hooks/rpc'
import { ownLoginsFor, runsAccount, runsLoginFor } from '@openagt/github'
import type { Reporter } from './body.js'

// The account a report goes out as (#2768): one of OpenAgent's GitHub accounts, never the person's
// own `gh`. The person's own account when OpenAgent has it, so the issue is theirs; else the one
// their runs use, an agent's, and the issue's text then opens with who reported it.

/** The account a report is posted as, and who reported it when that is somebody else's account. */
export interface PostsAs {
  login: string
  /** Who reported it: set when the account is not the person's own, and something is known of them. */
  reporter?: Reporter
}

/** OpenAgent's GitHub accounts on this computer, and where the picks among them are kept. */
export interface Accounts {
  logins: readonly string[]
  /** The file of the picks: which account runs use, and on a machine shared by a team, whose each is. */
  picks: string
}

/** Who is reporting, as the dashboard knows them: on a machine shared by a team their sign-in, else their profile. */
async function personOf(host: RpcComputerHost): Promise<Reporter> {
  if (host.caller) return { login: host.caller.login, ...(host.caller.name !== undefined ? { name: host.caller.name } : {}) }
  const { name, login } = await host.settings.get(PERSON_INFO)
  return { ...(name !== undefined ? { name } : {}), ...(login !== undefined ? { login } : {}) }
}

/** The account the person calling posts as; none when OpenAgent has no GitHub account they may use. */
export async function postsAs(host: RpcComputerHost, { logins, picks }: Accounts): Promise<PostsAs | undefined> {
  const person = await personOf(host)
  // The ones they added; on a machine of one person, every one.
  const own = ownLoginsFor(host.caller, logins, picks)
  const theirs = person.login === undefined ? undefined : own.find(login => sameLogin(login, person.login!))
  if (theirs !== undefined) return { login: theirs }
  const login = host.caller ? agentAccount(own, runsLoginFor(host.caller, logins, picks)) : runsAccount(logins.map(each => ({ login: each, ok: true })), picks)
  if (login === undefined) return undefined
  return { login, ...(person.name !== undefined || person.login !== undefined ? { reporter: person } : {}) }
}

/** On a machine shared by a team: an account the person added before one shared with them, the one their runs use first. */
function agentAccount(own: readonly string[], runs: string | undefined): string | undefined {
  return (runs !== undefined && own.includes(runs) ? runs : own[0]) ?? runs
}
