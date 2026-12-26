import { sessionsHomeOf, type GitAccounts } from '@openagt/hooks'
import { handedDownHooks } from '../handed-down.js'

/**
 * The account a run works as at the project's git host, asked before the run starts: of the
 * modules of the distribution handed down to this process, the one that
 * answers for the project's repository says (`account.access`' `runAs`). Nothing here names a git
 * host or a module. Inside the run, that module's own step sets the account in the run's
 * environment.
 */

/** The handed-down distribution's accounts; none when none was handed down, or it cannot be read. */
function handedDownAccounts(): Promise<GitAccounts | undefined> {
  return handedDownHooks().then(hooks => hooks?.gitAccounts, () => undefined)
}

/**
 * The environment a run gets to work as an account at the git host, and that account's login: the
 * one the computer's runs use, or `user`, the session's own. Nothing when no module answers for the
 * project's repository. One the module cannot give is a refusal, OpenAgent having no account there
 * among them: a run never goes on as someone else, the person's own login included.
 *
 * A session with no project, whose folder is on no host, may reach any of them (a clone, a new
 * repository, the person's pull requests): the first module that gives the account. With no
 * account named and none given, nothing, and no refusal: such a session needs no git host. One
 * named that no module gives is refused.
 */
export async function gitHostEnv(repo: string, user?: string, accounts?: GitAccounts): Promise<{ ok: true; env: Record<string, string>; login?: string } | { ok: false; error: string }> {
  const session = (await sessionsHomeOf(repo)) !== undefined
  const said = await (accounts ?? (await handedDownAccounts()))?.runAs(session ? undefined : repo, user)
  if (said?.ok) return { ok: true, env: said.env, ...(said.login ? { login: said.login } : {}) }
  if (user === undefined && (said === undefined || session)) return { ok: true, env: {} }
  return { ok: false, error: said?.error ?? `${session ? 'OpenAgent has no git host here' : 'this project has no git host'}, so no run can work as ${user}` }
}

/**
 * Whether a pull request can be opened at the host of `remote`, a repository's address
 * (`git.example.com/me/shop`): one of the modules has an account of OpenAgent's there
 * (`account.access`' `hosts`). A host none of them can be asked about takes none.
 */
export async function takesRequests(remote: string, accounts?: GitAccounts): Promise<boolean> {
  const host = remote.split('/')[0]
  const rows = await (accounts ?? (await handedDownAccounts()))?.hosts().catch(() => [])
  return (rows ?? []).some(row => row.host === host)
}

/**
 * Whether pull request `number` of `branch` was merged at the project's git host with `tip` as the
 * branch's last commit: what tells a finished run's work merged where git cannot, a request
 * squashed there. Not merged while the host is still being asked, where it does not say which
 * commit it merged, and where no module answers for the project's repository.
 */
export async function requestMerged(repo: string, branch: string, number: number, tip: string, accounts?: GitAccounts): Promise<boolean> {
  const lookup = await (accounts ?? (await handedDownAccounts()))?.mergeCommit(repo, branch, number)
  return lookup !== undefined && !lookup.pending && lookup.commit !== undefined && lookup.head === tip
}

/** Whether a module answers for the git host of the project at `repo`; a session with no project may reach one all the same. */
export async function hasGitHost(repo: string, accounts?: GitAccounts): Promise<boolean> {
  if ((await sessionsHomeOf(repo)) !== undefined) return true
  return (await (accounts ?? (await handedDownAccounts()))?.runAs(repo)) !== undefined
}
