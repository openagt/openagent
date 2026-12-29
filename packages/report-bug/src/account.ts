import { gitAccountsOf } from '@openagt/git-branches/plugin'
import { PERSON_INFO } from '@openagt/ui/person-info'
import { sameLogin } from '@openagt/team'
import type { RpcComputerHost } from '@openagt/ui/rpc'
import type { Reporter } from './body.js'

// The account a report goes out as (#2768): one of OpenAgent's GitHub accounts, never the person's
// own `gh`, asked of the module that keeps them through the host (`gitAccountsOf`). The person's own
// account when OpenAgent has it, so the issue is theirs; else the one their runs use, an agent's,
// and the issue's text then opens with who reported it.

/** Where the reports go: the git host OpenAgent's repository is on. */
const HOST = 'github.com'

/** The account a report is posted as, and who reported it when that is somebody else's account. */
export interface PostsAs {
  login: string
  /** What `gh` takes in its environment to work as the account. */
  env: Record<string, string>
  /** Who reported it: set when the account is not the person's own, and something is known of them. */
  reporter?: Reporter
}

/** Who is reporting, as the dashboard knows them: on a machine shared by a team their sign-in, else their profile. */
async function personOf(host: RpcComputerHost): Promise<Reporter> {
  if (host.caller) return { login: host.caller.login, ...(host.caller.name !== undefined ? { name: host.caller.name } : {}) }
  const { name, login } = await host.settings.get(PERSON_INFO)
  return { ...(name !== undefined ? { name } : {}), ...(login !== undefined ? { login } : {}) }
}

/** The account the person calling posts as; none when OpenAgent has no GitHub account they may use. */
export async function postsAs(host: RpcComputerHost): Promise<PostsAs | undefined> {
  const person = await personOf(host)
  // The accounts the person may use: on a machine shared by a team, theirs and the shared ones.
  const logins = (await gitAccountsOf(host.plugins).hosts()).find(each => each.host === HOST)?.logins ?? []
  const theirs = person.login === undefined ? undefined : logins.find(login => sameLogin(login, person.login!))
  // In no project: a report is about OpenAgent, whatever page it is written on.
  const account = await gitAccountsOf(host.plugins).runAs(undefined, theirs)
  if (!account?.ok || account.login === '') return undefined
  const own = person.login !== undefined && sameLogin(account.login, person.login)
  return { login: account.login, env: account.env, ...(!own && (person.name !== undefined || person.login !== undefined) ? { reporter: person } : {}) }
}
