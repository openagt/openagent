import { gitAccounts, HOST } from '@openagt/github'
import { sessionsHomeOf } from '@openagt/local-data'

/**
 * The account a run works as on GitHub, asked before the run starts (`gitAccounts.runAs`). Inside
 * the run, a step of its own sets the account in the run's environment.
 */

/**
 * The environment a run gets to work as an account on GitHub, and that account's login: the
 * one the computer's runs use, or `user`, the session's own. Nothing for a project that is not on
 * GitHub. One that cannot be given is a refusal, OpenAgent having no account there
 * among them: a run never goes on as someone else, the person's own login included.
 *
 * A session with no project, whose folder is on no host, may reach GitHub all the same (a clone, a
 * new repository, the person's pull requests). With no account named and none given, nothing, and
 * no refusal: such a session needs no git host. One named that is not given is refused.
 */
export async function gitHostEnv(repo: string, user?: string): Promise<{ ok: true; env: Record<string, string>; login?: string } | { ok: false; error: string }> {
  const session = (await sessionsHomeOf(repo)) !== undefined
  const said = await gitAccounts.runAs(session ? undefined : repo, user)
  if (said?.ok) return { ok: true, env: said.env, ...(said.login ? { login: said.login } : {}) }
  if (user === undefined && (said === undefined || session)) return { ok: true, env: {} }
  return { ok: false, error: said?.error ?? `this project is not on GitHub, so no run can work as ${user}` }
}

/** Whether a pull request can be opened at the host of `remote`, a repository's address (`github.com/me/shop`): GitHub alone. */
export function takesRequests(remote: string): boolean {
  return remote.split('/')[0] === HOST
}

/**
 * Whether pull request `number` of `branch` was merged with `tip` as the
 * branch's last commit: what tells a finished run's work merged where git cannot, a request
 * squashed there. Not merged while GitHub is still being asked, where it does not say which
 * commit it merged, and for a project that is not on GitHub.
 */
export async function requestMerged(repo: string, branch: string, number: number, tip: string): Promise<boolean> {
  const lookup = await gitAccounts.mergeCommit(repo, branch, number)
  return !lookup.pending && lookup.commit !== undefined && lookup.head === tip
}

/** Whether the project at `repo` is on GitHub; a session with no project may reach it all the same. */
export async function hasGitHost(repo: string): Promise<boolean> {
  if ((await sessionsHomeOf(repo)) !== undefined) return true
  return (await gitAccounts.runAs(repo)) !== undefined
}
