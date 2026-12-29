import { homedir } from 'node:os'
import { nodeGitRunner, remoteHostOf } from '@openagt/git'
import type { GitAccess } from '@openagt/git-branches'
import { callerNow } from '@openagt/team'
import { HOST, accountLogins, accountsRoot, readFacts, runEnv } from './accounts.js'
import { nodeGhRunner } from './gh.js'
import { cliAnswer, hostAccounts } from './host-accounts.js'
import { isOnGithub, pushTargetAs, type GithubRunDeps } from './in-run.js'
import { keptPeople, type GitHubPerson } from './people.js'
import { pushAsAccount } from './publish.js'
import { mergeLookup } from './pulls.js'
import { teamLogin } from './team.js'
import { accountNamed, tokenOf } from './working-account.js'

// OpenAgent's GitHub accounts, used outside a run: the one git work goes as on GitHub (a push or a
// fetch a person's press makes), where a person's push goes (its fork, for an account that cannot
// write to the project), whether a run could work as one before it starts, and the people GitHub
// knows behind a project's commit emails. What a run does on GitHub is `in-run.ts`'s.

/** Where a pull request stands on GitHub: still being asked, or answered (with its merge commit when merged, and the last commit of the branch it merged, when GitHub says it). */
export type MergeLookup = { pending: true } | { pending: false; commit?: string; head?: string }

/** A branch pushed as an account: with the fork it went to when not the project itself; or why not, in words for a person. */
export type PushedAs = { ok: true; fork?: string } | { ok: false; error: string }

/** The account a session works as: its login, and what the session's environment gets for it. */
export interface RunAccount {
  ok: true
  login: string
  env: Record<string, string>
}

/** OpenAgent's GitHub accounts, as git work and presses outside a run use them ({@link gitAccounts}). */
export interface GitAccounts {
  /** How git reaches `remote`, an https address, as the account runs use; none for a remote that is not on GitHub, or with no account. */
  git(remote: string): Promise<GitAccess | undefined>
  /** The logins of the accounts GitHub still takes. */
  logins(): Promise<string[]>
  /** The commit pull request `number` of `branch` merged as, in the repository at `dir`; not merged for a repository that is not on GitHub. */
  mergeCommit(dir: string, branch: string, number: number): Promise<MergeLookup>
  /**
   * What a session in the repository at `dir` gets to work as `login`, else as the account runs
   * use; in words why not, OpenAgent having no such account among them. `dir` none: a session with
   * no project, whose folder is on no host and which may reach GitHub all the same. None for a
   * repository that is not on GitHub.
   */
  runAs(dir: string | undefined, login?: string): Promise<RunAccount | { ok: false; error: string } | undefined>
  /** The people behind these commit emails of the repository at `dir`, as GitHub knows them; nobody for a repository that is not on GitHub, or while GitHub cannot say. */
  people(dir: string, emails: readonly string[]): Promise<GitHubPerson[]>
  /**
   * Push `branch` of the repository at `dir`, as a person's press of the dashboard's pushes it, where
   * the account runs use pushes: the project itself, or the account's fork, made ready, where it
   * cannot write to the project. None for a repository that is not on GitHub.
   */
  push(dir: string, branch: string): Promise<PushedAs | undefined>
}

/** What the accounts work with; the real one when absent. */
export interface GitAccountsDeps extends Pick<GithubRunDeps, 'onGithub' | 'pushTarget'> {
  /** How git outside a run reaches a repository on GitHub: as the account runs use; none when OpenAgent has none. */
  reach?: () => Promise<GitAccess | undefined>
  /** What a run, its git and gh asked in `dir`, gets to work as OpenAgent's account `login`, else the one runs use; in words why not. */
  runAs?: (dir: string, login: string | undefined) => Promise<RunAccount | { ok: false; error: string }>
  /** The GitHub accounts behind these commit emails of the repository at `dir`. */
  people?: (dir: string, emails: readonly string[]) => Promise<GitHubPerson[]>
}

/** The GitHub accounts behind a repository's commit emails, kept a day: `github people` in this process. */
const githubPeople = keptPeople(async (dir, emails) => {
  const said = await cliAnswer(['people', ...emails], dir)
  if (!said.ok) throw new Error(said.error)
  return said.output as GitHubPerson[]
})

export function gitAccountsWith(deps: GitAccountsDeps = {}): GitAccounts {
  const onGithub = deps.onGithub ?? isOnGithub
  const forkFor = deps.pushTarget ?? pushTargetAs
  const reach = deps.reach ?? runsAccountAccess
  const runAs = deps.runAs ?? accountEnv
  const people = deps.people ?? githubPeople
  return {
    git: async remote => (remoteHostOf(remote) === HOST ? reach() : undefined),
    logins: hostAccounts,
    mergeCommit: async (dir, branch, number) => ((await onGithub(dir)) ? mergeLookup(dir, branch, number) : { pending: false }),
    // A session with no project is asked in the person's home folder: its folder is on no host, and the sessions home is not made before its first session.
    runAs: async (dir, login) => (dir === undefined ? runAs(homedir(), login) : (await onGithub(dir)) ? runAs(dir, login) : undefined),
    async people(dir, emails) {
      if (!(await onGithub(dir))) return []
      try {
        return await people(dir, emails)
      } catch (error) {
        console.error(`[github] the people behind commit emails could not be read: ${words(error)}`)
        return []
      }
    },
    // A person's Publish branch: where Open PR pushes, the account's fork where it cannot write to the project (publish.ts).
    async push(dir, branch) {
      if (!(await onGithub(dir))) return undefined
      const access = await reach()
      if (!access) return { ok: false, error: 'OpenAgent has no account to push this branch as: add one in Settings › Accounts.' }
      // One that failed is said, never left to a push to the wrong place.
      return pushAsAccount(dir, branch, nodeGitRunner(access.env), cwd => forkFor(cwd, access.env)).catch(error => ({ ok: false, error: words(error) }))
    },
  }
}

/** OpenAgent's GitHub accounts on this computer. A test puts its own in place (`standInAccounts`, `@openagt/github/testing`). */
export const gitAccounts: GitAccounts = gitAccountsWith()

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What `github env` gives a run in `dir` to work as `login`, else as the account runs use: in this process, as an agent would run it. */
async function accountEnv(dir: string, login: string | undefined): Promise<RunAccount | { ok: false; error: string }> {
  const said = await cliAnswer(['env', ...(login !== undefined ? ['--user', login] : [])], dir)
  if (!said.ok) return said
  const { env, login: named } = (said.output ?? {}) as { env?: Record<string, string>; login?: string }
  return { ok: true, login: named ?? '', env: env ?? {} }
}

/**
 * git's way to GitHub as the account runs use, for git work outside a run: its token, never the
 * person's own login; no commit is made with it, so no name on commits. None when OpenAgent has no
 * account there, or its token cannot be read: the work is then refused by git, not done as someone else.
 */
async function runsAccountAccess(): Promise<GitAccess | undefined> {
  const gh = nodeGhRunner()
  const home = homedir()
  // On a machine shared by a team, git reaches GitHub as an account of the person's, or a shared one; with none, as nobody: public repositories only.
  const caller = callerNow()
  const login = caller ? teamLogin(caller, undefined, accountLogins(accountsRoot(process.env))) : undefined
  if (caller && login === undefined) return undefined
  try {
    const account = await accountNamed(login, home, gh, process.env)
    return { env: runEnv(await tokenOf(account.login, account.dir, home, gh), account.dir, readFacts(account.dir), process.env) }
  } catch {
    return undefined
  }
}
