import { homedir } from 'node:os'
import type { GitAccess, GitPlugin, SessionAccount } from '@openagt/git/plugin'
import { callerNow } from '@openagt/team'
import { remoteHostOf, nodeGitRunner } from '@openagt/git'
import { defineModule, type ModuleDefinition } from '@openagt/plugins'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import { mergeLookup, onPrMoved } from './pulls.js'
import { ownedRequests } from './session-requests.js'
import { HOST, accountLogins, accountsRoot, picksPath, readFacts, sessionEnv } from './accounts.js'
import { teamLogin } from './team.js'
import { nodeGhRunner } from './gh.js'
import { isOnGithub, pushTargetAs, type GithubSessionDeps } from './session-steps.js'
import { inDashboard, type DashboardDeps } from './in-dashboard.js'
import { inSession } from './in-session.js'
import type { UiPlugin } from '@openagt/ui/plugin'
import { cliAnswer, hostAccounts } from './host-accounts.js'
import { keptPeople, type GitHubPerson } from './people.js'
import { pushAsAccount } from './publish.js'
import { accountNamed, tokenOf } from './working-account.js'

/**
 * github, the module (#2394): its accounts outside a session (`GitPlugin`): the one git work goes
 * as on GitHub (a push or a fetch a person's press makes), where a person's push goes (its fork, for
 * an account that cannot write to the project), whether a session could work as one before it starts,
 * and the people GitHub knows behind a project's commit emails. Its skill, with the command it
 * teaches, is in every session of a project on GitHub: its text says the project's pull requests are
 * there, which is wrong anywhere else. What it does in a session on GitHub is `in-session.ts`'s, in the dashboard `in-dashboard.ts`'s, and the pull
 * requests it read are what the lists of sessions mark theirs by.
 */

/** What the module works with; the real one when absent. */
export interface GithubDeps extends GithubSessionDeps, DashboardDeps {
  /** How git outside a session reaches a repository on GitHub: as the account sessions use; none when OpenAgent has none. */
  reach?: () => Promise<GitAccess | undefined>
  /** What a session, its git and gh asked in `dir`, gets to work as OpenAgent's account `login`, else the one sessions use; in words why not. */
  runAs?: (dir: string, login: string | undefined) => Promise<SessionAccount | { ok: false; error: string }>
  /** The GitHub accounts behind these commit emails of the repository at `dir`. */
  people?: (dir: string, emails: readonly string[]) => Promise<GitHubPerson[]>
}

/** The GitHub accounts behind a repository's commit emails, kept a day: `github people` in this process. */
const githubPeople = keptPeople(async (dir, emails) => {
  const said = await cliAnswer(['people', ...emails], dir)
  if (!said.ok) throw new Error(said.error)
  return said.output as GitHubPerson[]
})

export function githubModule(deps: GithubDeps = {}): ModuleDefinition & GitPlugin & SessionPlugin & SkillsPlugin & UiPlugin {
  const onGithub = deps.onGithub ?? isOnGithub
  const forkFor = deps.pushTarget ?? pushTargetAs
  const reach = deps.reach ?? sessionsAccountAccess
  const runAs = deps.runAs ?? accountEnv
  const people = deps.people ?? githubPeople
  return defineModule<GitPlugin & SessionPlugin & SkillsPlugin & UiPlugin>({
    name: 'github',
    git: {
      accounts: {
        git: async remote => (remoteHostOf(remote) === HOST ? reach() : undefined),
        hosts: hostAccounts,
        mergeCommit: async (dir, branch, number) => ((await onGithub(dir)) ? mergeLookup(dir, branch, number) : undefined),
        // A session with no project is asked in the person's home folder: its folder is on no host, and the sessions home is not made before its first session.
        runAs: async (dir, login) => (dir === undefined ? runAs(homedir(), login) : (await onGithub(dir)) ? runAs(dir, login) : undefined),
        people: async (dir, emails) => ((await onGithub(dir)) ? people(dir, emails) : undefined),
        // A person's Publish branch: where Open PR pushes, the account's fork where it cannot write to the project (publish.ts).
        push: async (dir, branch) => {
          if (!(await onGithub(dir))) return undefined
          const access = await reach()
          if (!access) return { ok: false, error: 'OpenAgent could not use any account to push this branch. Add one in Settings › Accounts or, if there is one, check your connection and try again.' }
          return pushAsAccount(dir, branch, nodeGitRunner(access.env), cwd => forkFor(cwd, access.env))
        },
      },
    },
    sessions: { ...inSession(deps), requests: { read: ownedRequests, onMoved: onPrMoved } },
    ui: {
      ...inDashboard(deps),
      uninstall: {
        keeps: () => [
          { path: accountsRoot(process.env), holds: 'sign-ins of the GitHub accounts you added' },
          { path: picksPath(), holds: 'which GitHub account agents use' },
        ],
      },
    },
    skills: {
      // A session with no project too: it works on GitHub in its copies of repos (its pull requests, their comments) as a project's session does in its checkout.
      sessionSkills: async ({ project }) => (!project || (await onGithub(project.dir)) ? [{ name: 'github', dir: new URL('../', import.meta.url), command: 'github' }] : []),
    },
  })
}

export default githubModule()

/** What `github env` gives a session in `dir` to work as `login`, else as the account sessions use: in this process, as an agent would run it. */
async function accountEnv(dir: string, login: string | undefined): Promise<SessionAccount | { ok: false; error: string }> {
  const said = await cliAnswer(['env', ...(login !== undefined ? ['--user', login] : [])], dir)
  if (!said.ok) return said
  const { env, login: named } = (said.output ?? {}) as { env?: Record<string, string>; login?: string }
  return { ok: true, login: named ?? '', env: env ?? {} }
}

/**
 * git's way to GitHub as the account sessions use, for git work outside a session: its token, never the
 * person's own login; no commit is made with it, so no name on commits. None when OpenAgent has no
 * account there, or its token cannot be read: the work is then refused by git, not done as someone else.
 */
async function sessionsAccountAccess(): Promise<GitAccess | undefined> {
  const gh = nodeGhRunner()
  const home = homedir()
  // On a computer shared by a team, git reaches GitHub as an account of the person's, or a shared one; with none, as nobody: public repositories only.
  const caller = callerNow()
  const login = caller ? teamLogin(caller, undefined, accountLogins(accountsRoot(process.env))) : undefined
  if (caller && login === undefined) return undefined
  try {
    const account = await accountNamed(login, home, gh, process.env)
    return { env: sessionEnv(await tokenOf(account.login, account.dir, home, gh), account.dir, readFacts(account.dir), process.env) }
  } catch {
    return undefined
  }
}
