import { Refused, UsageError, parseCommandArgs, runCommandLine, helpRows, helpText, type Command, type Failure } from '@openagt/command'
import { projectRoot, copyPath } from '@openagt/sessions/folder'
import { followMerge } from '@openagt/git-branches'
import { loadHandedDown, projectId } from '@openagt/plugins'
import { projectNameOf, repositoryAddress, errorMessage, nodeGitRunner, type GitRunner } from '@openagt/git'
import { sessionsHomeOf } from '@openagt/local-data'
import { dashboardUrl } from '@openagt/local-data/secure-address'
import { hasBrew, installCommand, nodeGhRunner, type GhRunner } from './gh.js'
import { listRequests } from './requests.js'
import { failedLog, listChecks } from './checks.js'
import { pushTarget } from './fork.js'
import { readMayMerge } from './may-merge.js'
import { openRequest, type OpenOutcome } from './open.js'
import { closingOnlyOnOwnLines } from './closing.js'
import { closeRequest, mergeRefusal, mergeRequest, type MergeRefusal, type WatchStarter } from './merge.js'
import { spawnMergeWatch, watchAndMerge } from './merge-watch.js'
import { tellPullRequestMerged } from './merged.js'
import type { MergedPullRequest, PullRequestMergedArgs } from './plugin.js'
import { GIT_HOST_NAME, homeUrlFor, pushFork } from './home.js'
import { MAX_PEOPLE, peopleByEmail } from './people.js'
import { createRepository, offerRepository, type CreateOffer, type CreateOutcome } from './create.js'
import { publicProfile, type ProfileFetch } from './profile.js'
import { listRepos } from './repos.js'
import { sessionsPage } from './session-link.js'
import { noteOpened, openedNoteBeside, openedNoteIn, readOpened } from './opened.js'
import { DIARY_ENV, bylineOf, replyToOf, writeComment, editComment, editedOf, writerOf, type Writer } from './comment.js'
import { picturesOf, withPictures } from './attach.js'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { HOST, accountDir, accountsRoot, asAccount, forgetAccount, ghState, gitConfig, installedAccounts, isGithubLogin, loginUnderWay, picksPath, stopLogin, readFacts, sessionEnv, sessionsAccount, settleAdded, startLogin, workflowScopeCommand, type LoggingIn } from './accounts.js'
import { jobFiles, jobState, startJob, type JobState } from './job.js'
import { accountNamed, ghAs, tokenOf, workingGh } from './working-account.js'

/**
 * The command line over the package (#1820): the same functions for an agent in a shell or a
 * person, and for the module itself, which runs them in its own process (`cliAnswer`). One
 * implementation, every surface a caller. It answers as every OpenAgent command does
 * (`runCommandLine`).
 *
 * Every command acts on the repository the working directory is in: `gh` finds the repository
 * and its remote from there, as it does for a person.
 *
 * The commands that talk to GitHub work as one of OpenAgent's own accounts, never as the
 * person's `gh`: inside a session, the account the session was given; elsewhere, the account sessions use.
 * With none, they are refused, and say where one is added.
 */

export const USAGE = `usage: github <command>

${helpRows([
  ['requests [--repo <owner/name>] [--branch <b>] [--state open|merged|all] [--since <iso>] [--numbers <n,n,…>]', `the project's newest pull requests, or repository <owner/name>'s with --repo, newest first, or with --numbers alone the ones of these numbers, however old: number, url, state, title, draft, branch, head, base (the branch it goes into), createdAt, mergedAt, mergeCommit`],
  ['checks [--repo <owner/name>]', `the checks of the project's open pull requests, or repository <owner/name>'s with --repo, every one's in one read: [{ url, checks: [{ name, state, startedAt, endedAt, url }] }], state waiting, running, passed, failed or skipped`],
  ['check-log <url>', `the log of the failed GitHub Actions job at <url> (a check's page), its failed steps', or the whole job's while other jobs of its run go on: { log }; of one over 20,000 characters, its end, after a line that says how much was left out and the command that prints the whole log; none for a check of another app or a log GitHub no longer has`],
  ['comment --edit <comment> --body <text> [--attach <file>]...', `write a comment of an issue's or a pull request's conversation anew, by its id or its url (…#issuecomment-<id>), as \`comment <number>\` answered it: its text is <text>, opened and marked as a new comment is. An edit reaches nobody by email: for an agent saying how a fix it announced in that comment ended. --attach as for a new comment`],
  ['comment <number> --body <text> [--reply-to <comment>] [--attach <file>]...', `post a comment on issue, pull request or discussion <number>: its id and url. With --reply-to, a line comment of pull request <number> by its id or its url (…#discussion_r<id>), a reply in that line comment's thread instead, where its reviewer reads it; or a comment of discussion <number>, by its id or its url (…#discussioncomment-<id>), a reply in that comment's thread, where its writer reads it. It opens with the agent provider's logo, the model and the effort, as the agent's session record says (found through AGENT_DIARY, which its runner sets), else the line 🤖 automated, then a link to the session on the dashboard when the session is known, as a pull request's first line; a hidden mark after the text, so github-auto-reply never takes it for a person's. --attach, once per picture (png, jpg, gif, webp or svg, 10 MB at most), puts <file> in the comment: where <text> shows it as ![alt](<file>), by the same path or by its file name alone, else at the end, its alt text what follows a # (\`./shot.png#The new menu\`); GitHub keeps the picture, and takes one only from an account that can write to the repository. When one cannot be sent, or <text> shows one that is neither attached nor a web address, nothing is posted`],
  ['header', `the header \`comment\` and \`open\` put on the first line of what they post, for what an agent posts any other way, such as an issue: { header }, the agent provider's logo, the model and the effort, and a link to the session on the dashboard. Asks GitHub nothing`],
  ['open [--branch <b>] [--fork <owner/repo>] --title <t> [--body <text>] [--base <b>] [--draft] [--merge]', `open the pull request of branch <b> (default: the current branch), its body opened with the line a comment opens with: what wrote it, and whether an automation or a person's session started the session, a link to that session on the dashboard, at the address it is reached at (its secure address, else http://localhost:4200); it closes only the issues a line of its own closes (\`Closes #<number>\`): in a sentence, such as "does not close #12", "issue" is put before the number, since GitHub would close it, and stderr says so; an open one is answered as it is; --base names the branch it goes into (default: the repository's default branch); --merge lands it on green, except where a ruleset forbids the account to merge into that branch, and, in an agent's session, where it closes an issue opened by someone who cannot write to the project: then it stays open for a person to merge (merge-refused, with the ruleset or the issues). An account that cannot write to the project pushes to its fork (\`fork\`), and the request goes from there; --fork names it where the copy's push address does not: the branch must then be on that fork already. In an agent's session, the request it opens is noted beside the session's log (AGENT_DIARY), so its session lists it, from whichever clone it was opened. Run from the branch's own copy, clean, the latest of the branch it goes into is merged in and the branch pushed first, so a request is never opened or left conflicting with it, nor from a branch origin lacks; elsewhere, or with such a --fork, the branch must be on the remote already; a merge that conflicts is undone, and nothing is opened or pushed (conflict, with its files)`],
  ['fork', `where this copy pushes, as the account: { fork } when the account cannot write to the project, its fork made or brought up to the project's default branch, and made this copy's push address where the copy is a session's own (its copy of the project, or a clone in its session's folder); any other clone's push address is left as it is, and pushTo is the address to push to, then open with --fork; with behind, GitHub's line on why, when it could not be brought up; {} when it pushes to the project itself`],
  ['merge <number> [--user <login>]', `land pull request <number> as the account <login> (default: the account sessions use): a draft is marked ready, then the merge is armed as --merge arms it, refused where --merge is`],
  ['may-merge [--user <login>] [--base <branch>]', `whether the account <login> (default: the account sessions use) may merge into <branch> (default: the project's default branch): { repo, write, merge, ruleset? }. It takes write access on GitHub (write), and no ruleset that forbids the account to update the branch: ruleset is the one that does, { name, branch, url }`],
  ['close <number>', 'close pull request <number> without merging it; its branch stays, and it can be reopened on GitHub'],
  ['watch <number>', `wait for pull request <number>'s checks and merge it once they pass, telling the plugins it merged as merge does; what --merge starts where the repository has no auto-merge, and refuses where --merge would`],
  ['merged <number>', `tell the plugins on in the project that pull request <number> merged, as merge tells them, so each closes what it closes: { closed }; what OpenAgent runs when it sees a request merged otherwise (GitHub's auto-merge, a person on GitHub); a request not merged is refused (not-merged)`],
  ['home', `the project's page on GitHub, from its origin remote`],
  ['profile <login>', `a GitHub user's public profile, read with no login: { login, name, avatar } (a picture's https address); what a person copies into OpenAgent as their own name and picture`],
  ['repos [--user <login>] [--owner <name>]', 'the repositories of <name>, a GitHub user or organization (default: the account itself), as the account <login> (default: the account sessions use) sees them, its private ones too: { login, owner, repos: [{ address, url, private, pushedAt, description }] }, the newest pushed first, at most 300'],
  ['people <email>...', `the GitHub accounts behind the project's commit emails: [{ email, login, avatar }], one per email a commit of the repository's is signed with by an account, or that is GitHub's own address for one (at most 20 asked at once); any other email is left out`],
  ['accounts [--host <host>]', `OpenAgent's own GitHub accounts and the one its sessions use: { host, name, requestWord, logo, tool, installed, install, accounts: [{ login, forSessions, ok, avatar, addWorkflowScope? }], loggingIn? }; a host other than github.com is refused (not-mine)`],
  ['login', 'add an account to OpenAgent, signed in in the browser: { code, url }, the code typed at url; gh waits on for the yes.'],
  ['stop-login', `give up the login under way: its gh stops waiting, nothing of it is kept. The account is OpenAgent's own: the person's gh, git and keychain stay as they are`],
  ['install', `put gh on this computer with no admin: Homebrew where it is, else GitHub's build into ~/.local/bin; answers once it started, and accounts says installing until it ended, then installFailed if it did`],
  ['env [--user <login>]', 'the environment a session gets to work as <login> (default: the account sessions use): { env }, its gh folder, its token for gh and for git, its name on commits; refused (no-account) when OpenAgent has no account'],
  ['git-config [--user <login>]', `the git settings that make git push and fetch as <login> (default: the account sessions use), asking gh for its login when git needs it: { login, host, config: [[key, value]] }; no secret in them, so they may be kept in a repository's own config`],
  ['forget <login>', 'OpenAgent forgets <login>; the token is not ended, and goes on working wherever else it is'],
  ['create [--check]', 'create a private repository for a project with no origin, named <account>/<folder>, set it as origin and push; --check only says which repository that would be'],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a failure (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a session of the CLI sees. */
export interface CliIo {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

/** What the commands work with besides the command line: gh, git, and what reaches past this process. */
interface Services {
  gh: GhRunner
  git: GitRunner
  /** Start the merge watcher for a request; the default starts this package's own process. */
  watch: WatchStarter
  /** The environment the command runs in; the default is this process's. */
  env: NodeJS.ProcessEnv
  /**
   * What writes the comment or request, where the caller knows it: the session a press of the dashboard's opens a
   * request for. Else the session record beside the agent's log (`AGENT_DIARY`) says it.
   */
  writer?: Writer
  /** Whether Homebrew is here; the default asks. */
  hasBrew: () => Promise<boolean>
  /** Start an install command, going on after the command answers; the default runs it in a shell of its own. */
  shell: (command: string) => Promise<void>
  /** How the install started last went; the default reads it off its files. */
  installing: () => JobState | undefined
  /** Start a browser login into OpenAgent's accounts' folder; the default runs gh. */
  login: (root: string) => Promise<LoggingIn>
  /** The browser login under way; the default reads it off its files. */
  underWay: () => LoggingIn | undefined
  /** Give up the browser login under way; the default stops its gh. */
  stopLogin: (root: string) => void
  /** What reads a public profile from GitHub; the default is `fetch`. */
  fetch: ProfileFetch
  /** Tell the plugins on in the project that a pull request merged, answering what they closed; the default tells them through the distribution handed down to this process. */
  merged: (args: PullRequestMergedArgs) => Promise<string[]>
}

/** What a session of the CLI may be given instead of the real services: for tests. */
export type CliDeps = Partial<Services>

/** The real services: this process's gh, git, environment and network. */
function realServices(): Services {
  return {
    gh: nodeGhRunner(),
    git: nodeGitRunner(),
    watch: spawnMergeWatch,
    env: process.env,
    hasBrew,
    shell: command => startJob(jobFiles('install'), command),
    installing: () => jobState(jobFiles('install')),
    login: startLogin,
    underWay: loginUnderWay,
    stopLogin,
    fetch,
    merged: async args => {
      const plugins = await loadHandedDown()
      return plugins !== undefined ? tellPullRequestMerged(plugins, args) : []
    },
  }
}

/** What every command is handed: the services, the directory it runs in, and the stream a person reads. */
interface Context extends Services {
  cwd: string
  stderr: (line: string) => void
}

/**
 * Whether a person asks, not an agent: outside any agent's session, which its runner hands the log
 * of (`AGENT_DIARY`). An agent's request for an issue opened by someone who cannot write to the
 * project never merges by itself; a person's Merge, on the dashboard, is theirs to press.
 */
const byPerson = (env: NodeJS.ProcessEnv): boolean => !env[DIARY_ENV]

/** Why a request does not merge by itself, as the end of a line for a person. */
function refusalLine(why: MergeRefusal): string {
  if ('ruleset' in why) {
    const { name, branch, url } = why.ruleset
    return `the ruleset "${name}"${url !== undefined ? ` (${url})` : ''} forbids this account to merge into ${branch}: leave it to a maintainer whom the ruleset lets merge`
  }
  const each = why.issues.map(issue => `#${issue.number}${issue.by !== undefined ? ` by @${issue.by}` : ''}`)
  return `it closes an issue opened by someone who cannot write to the project (${each.join(', ')}): a person with write access merges it`
}

/** What writes on GitHub: its {@link Services.writer}, else the session record beside the agent's log. */
async function writing(writer: Writer | undefined, env: NodeJS.ProcessEnv): Promise<Writer | undefined> {
  return writer ?? (await writerOf(env[DIARY_ENV]))
}

/**
 * The first line of a comment or a pull request: what writes it, and who started the session, a link to the session's page on the
 * dashboard at the address people reach it at (`dashboardUrl`). A session with no project has its page too:
 * `/session/<id>`. Out of any session, what writes it alone.
 */
async function firstLine(writer: Writer | undefined, env: NodeJS.ProcessEnv, cwd: string, git: GitRunner): Promise<{ line: string }> {
  const writes = await writing(writer, env)
  const root = await sessionProject(writes, env, cwd, git)
  if (root === undefined) {
    const session = writes?.session !== undefined && (await ofNoProject(env, cwd)) ? `${sessionsPage(await dashboardUrl(env), undefined)}/${encodeURIComponent(writes.session)}` : undefined
    return { line: bylineOf(writes, session !== undefined ? { session } : {}) }
  }
  const project = sessionsPage(await dashboardUrl(env), root)
  return { line: bylineOf(writes, writes?.session !== undefined ? { session: `${project}/${encodeURIComponent(writes.session)}` } : {}) }
}

/**
 * The folder of the project the session that writes is in: the one its writer names, else the one
 * whose copy keeps the agent's log (`AGENT_DIARY`), else the one `cwd` is in. Not `cwd`'s
 * first: a session works in its copies of the repos its project adds beside its own too, and a copy of
 * `vike-react` in a session of the project `vike` is no project's (#2657). Nothing out of a project.
 */
async function sessionProject(writes: Writer | undefined, env: NodeJS.ProcessEnv, cwd: string, git: GitRunner): Promise<string | undefined> {
  if (writes?.project !== undefined) return writes.project
  const diary = env[DIARY_ENV]
  const kept = diary !== undefined ? await projectRoot(dirname(diary), git).catch(() => undefined) : undefined
  if (kept !== undefined) return kept
  // A session's own folder, and the copies in it, are no project's.
  if ((await sessionsHomeOf(cwd, env)) !== undefined) return undefined
  return projectRoot(cwd, git).catch(() => undefined)
}

/**
 * Whether the session that writes, in no project, is a session with no project: its log kept in its own
 * folder in the sessions home, or, with no log (a press of the dashboard's), what writes from there.
 */
async function ofNoProject(env: NodeJS.ProcessEnv, cwd: string): Promise<boolean> {
  const diary = env[DIARY_ENV]
  return (await sessionsHomeOf(diary !== undefined ? dirname(diary) : cwd, env)) !== undefined
}

/**
 * A request an agent's session opened, noted beside the session's log (`opened.ts`): wherever it opened it
 * from, a clone outside its session too, the request is the session's (#2664). Not a press of the
 * dashboard's (`writer`), which writes the request on the session's record itself, nor a person's.
 */
async function noteOfSession(writer: Writer | undefined, env: NodeJS.ProcessEnv, request: { number: number; url: string }, branch: string): Promise<void> {
  const diary = env[DIARY_ENV]
  const note = writer === undefined && diary !== undefined ? openedNoteBeside(diary) : undefined
  if (note !== undefined) await noteOpened(note, request, branch).catch(() => {})
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, deps: CliDeps = {}): Promise<number> {
  const context: Context = { ...realServices(), ...deps, cwd: io.cwd, stderr: io.stderr }
  return runCommandLine(argv, io, { program: 'github', usage: USAGE, commands: COMMANDS, failure: GIT_HOST_FAILED }, context)
}

/** A failure no command meant: the git host, or `gh` talking to it, said no in a way no rule names. */
const GIT_HOST_FAILED: Failure = { reason: 'git-host-failed', detail: errorMessage }

/** A command that talks to GitHub: it works as one of OpenAgent's accounts, its `gh` made so before it runs (`working-account.ts`). */
function asOpenAgent(command: Command<[Context]>): Command<[Context]> {
  return async (args, ctx) => command(args, { ...ctx, gh: await workingGh(ctx) })
}

/** `gh` working as OpenAgent's account `user` when named (`--user`), else as {@link asOpenAgent} works. */
function accountGh(user: string | undefined, ctx: Context): Promise<GhRunner> {
  return user !== undefined ? ghAs(user, ctx) : workingGh(ctx)
}

/**
 * A pull request merged: the project's folder comes up to it, and the plugins on in the project are
 * told (`pullRequestMerged`), so they close what it closes right then, not at
 * the next update from the tracker. Neither stops the merge's answer. Answers what they closed.
 */
async function landed(cwd: string, number: number, { gh, git, merged }: Pick<Services, 'gh' | 'git' | 'merged'>): Promise<string[]> {
  await followMerge(await projectRoot(cwd, git), { git, origin: git }).catch(() => false)
  const view = await pullRequestView(cwd, number, gh).catch(() => undefined)
  if (view === undefined) return []
  return tellMerged(cwd, view.pullRequest, { git, merged }).catch(() => [])
}

/**
 * Tell the plugins on in the project of `cwd` that `pullRequest` merged, as `merged` tells them. Whether
 * a session opened it is what the session noted while it works (`opened.ts`), its record saying it only later.
 */
async function tellMerged(cwd: string, pullRequest: MergedPullRequest, { git, merged }: Pick<Services, 'git' | 'merged'>): Promise<string[]> {
  const root = await projectRoot(cwd, git)
  const remote = await repositoryAddress(root, git)
  const project = { id: projectId(root), name: await projectNameOf(root, git), dir: root, ...(remote !== undefined ? { remote } : {}) }
  return merged({ project, pullRequest, openedBy: async session => (await readOpened(openedNoteIn(copyPath(root, session), session))).some(pr => pr.url === pullRequest.url) })
}

/** Request `number` as GitHub says it: how it stands (OPEN, MERGED, CLOSED), and its address and body, which say what it closes. Throws when GitHub cannot say. */
async function pullRequestView(cwd: string, number: number, gh: GhRunner): Promise<{ state: string; pullRequest: MergedPullRequest }> {
  const view = JSON.parse(await gh(['pr', 'view', String(number), '--json', 'state,url,body'], cwd)) as { state?: unknown; url?: unknown; body?: unknown }
  if (typeof view.url !== 'string') throw new Error(`GitHub named no pull request ${number}`)
  return { state: typeof view.state === 'string' ? view.state : '', pullRequest: { number, url: view.url, ...(typeof view.body === 'string' ? { body: view.body } : {}) } }
}

/** What GitHub answers `ask`; when it cannot, a `git-host-failed` refusal whose line says what could not be done, and why. */
async function gitHostAnswer<T>(what: string, ask: () => Promise<T>): Promise<T> {
  try {
    return await ask()
  } catch (err) {
    const detail = errorMessage(err)
    throw new Refused({ ok: false, reason: 'git-host-failed', detail }, `${what}: ${detail}`)
  }
}

/** The logo OpenAgent draws the host's card with. */
const LOGO = readFileSync(new URL('../assets/github.svg', import.meta.url), 'utf8').trim()

/** One of OpenAgent's own GitHub accounts, as the Accounts page lists it. */
export interface GithubAccount {
  login: string
  /** The one OpenAgent's sessions use. */
  forSessions: boolean
  /** Whether GitHub still takes its login. */
  ok: boolean
  /** Its token lacks the `workflow` scope (signed in before OpenAgent asked for it): the command that adds it, beside signing in again. */
  addWorkflowScope?: string
  /** Its public picture: an https address. */
  avatar: string
  /** On a computer shared by a team: whose it is, in words ("@brillout's"), whether it is the caller's, and whether its owner shares it. */
  of?: string
  mine?: boolean
  shared?: boolean
  /** There: the caller may take it off this computer. */
  removable?: true
}

/** OpenAgent's GitHub accounts and what is missing for them: what `accounts` answers, and what the Accounts page is drawn from. */
export interface GithubAccounts {
  host: typeof HOST
  name: typeof GIT_HOST_NAME
  requestWord: 'pull request'
  /** Its logo, an SVG. */
  logo: string
  tool: 'gh'
  installed: boolean
  /** The command a press installs gh with, shown under the button; none where gh is here, or GitHub makes none for this computer. */
  install?: string
  accounts: GithubAccount[]
  /** A login waiting for the browser's yes: the code the person types, and where. */
  loggingIn?: LoggingIn
  /** The install a press started is going on. */
  installing?: true
  /** Why the last install failed, while gh is still not here. */
  installFailed?: string
}

/** OpenAgent's GitHub accounts, read with gh in `cwd`: each one asked of GitHub, the one sessions use, and gh's own state. */
export async function readAccounts(cwd: string, deps: CliDeps = {}): Promise<GithubAccounts> {
  return accountsOf({ ...realServices(), ...deps, cwd, stderr: () => {} })
}

async function accountsOf({ cwd, gh, env, hasBrew, underWay, installing }: Context): Promise<GithubAccounts> {
  const root = accountsRoot(env)
  await settleAdded(root, gh, cwd, undefined, picksPath(env)).catch(() => undefined)
  const state = await ghState(root, cwd, gh)
  const accounts = state.installed ? state.accounts : []
  const forSessions = sessionsAccount(accounts, picksPath(env))
  const loggingIn = state.installed ? underWay() : undefined
  const install = installing()
  const installWith = state.installed ? undefined : installCommand(await hasBrew())
  return {
    host: HOST,
    name: GIT_HOST_NAME,
    requestWord: 'pull request',
    logo: LOGO,
    tool: 'gh',
    installed: state.installed,
    ...(installWith !== undefined ? { install: installWith } : {}),
    // Each one's public picture, so a page shows whose it is with no login asked.
    // One whose token lacks the workflow scope says how to add it.
    accounts: accounts.map(({ workflow, ...a }) => ({
      ...a,
      forSessions: a.login === forSessions,
      avatar: `https://github.com/${encodeURIComponent(a.login)}.png?size=64`,
      ...(workflow === false ? { addWorkflowScope: workflowScopeCommand(accountDir(root, a.login)) } : {}),
    })),
    ...(loggingIn ? { loggingIn } : {}),
    // The install a press started: going on, or why it failed while gh is still not here.
    ...(install?.running ? { installing: true } : !state.installed && install?.failed !== undefined ? { installFailed: install.failed } : {}),
  }
}

const COMMANDS: Record<string, Command<[Context]>> = {
  requests: asOpenAgent(async (args, { cwd, gh }) => {
    const { values } = parseCommandArgs(args, { repo: { type: 'string' }, branch: { type: 'string' }, state: { type: 'string' }, since: { type: 'string' }, numbers: { type: 'string' } }, 0)
    const state = values.state ?? 'all'
    if (state !== 'open' && state !== 'merged' && state !== 'all') throw new UsageError(`--state is open, merged or all, not ${state}`)
    if (values.repo !== undefined && !/^[^/\s]+\/[^/\s]+$/.test(values.repo)) throw new UsageError('--repo names a repository as owner/name')
    if (values.numbers !== undefined) {
      if (!/^[1-9]\d*(,[1-9]\d*)*$/.test(values.numbers)) throw new UsageError('--numbers is pull request numbers, with commas between them')
      if (values.branch !== undefined || values.state !== undefined || values.since !== undefined) throw new UsageError('--numbers goes with --repo only')
      const numbers = values.numbers.split(',').map(Number)
      return gitHostAnswer('the pull requests could not be read', () => listRequests(cwd, { ...(values.repo ? { repo: values.repo } : {}), numbers }, gh))
    }
    return gitHostAnswer('the pull requests could not be read', () => listRequests(cwd, { ...(values.repo ? { repo: values.repo } : {}), ...(values.branch ? { branch: values.branch } : {}), state, ...(values.since ? { since: values.since } : {}) }, gh))
  }),

  checks: asOpenAgent(async (args, { cwd, gh }) => {
    const { values } = parseCommandArgs(args, { repo: { type: 'string' } }, 0)
    if (values.repo !== undefined && !/^[^/\s]+\/[^/\s]+$/.test(values.repo)) throw new UsageError('--repo names a repository as owner/name')
    return gitHostAnswer('the checks could not be read', () => listChecks(cwd, values.repo, gh))
  }),

  'check-log': asOpenAgent(async (args, { cwd, gh }) => {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const log = await failedLog(positionals[0], cwd, gh)
    return log !== undefined ? { log } : {}
  }),

  comment: asOpenAgent(async (args, { cwd, gh, git, env, writer }) => {
    const { values, positionals } = parseCommandArgs(args, { body: { type: 'string' }, 'reply-to': { type: 'string' }, edit: { type: 'string' }, attach: { type: 'string', multiple: true } }, 0, 1)
    const body = values.body
    if (body === undefined || !body.trim()) throw new UsageError('--body is required: the text of the comment')
    // `multiple` makes it a list, which the type parseCommandArgs answers does not say.
    const attach = [values.attach ?? []].flat()
    if (values.edit !== undefined) {
      if (positionals.length > 0 || values['reply-to'] !== undefined) throw new UsageError('--edit names the comment itself: no number and no --reply-to with it')
      const id = editedOf(values.edit)
      if (id === undefined) throw new UsageError(`--edit names a comment of an issue or a pull request by its id or its url (…#issuecomment-<id>), not "${values.edit}"`)
      const pictures = await picturesOf(cwd, attach, body)
      const comment = await gitHostAnswer('the comment could not be edited', async () => {
        const first = await firstLine(writer, env, cwd, git)
        return editComment(cwd, id, await withPictures(cwd, body, pictures, gh), first.line, gh)
      })
      return { ok: true, ...comment }
    }
    if (positionals.length === 0) throw new UsageError('expected 1 argument(s), got 0: the number of the issue, pull request or discussion')
    const number = numberArg(positionals[0]!)
    const replyTo = values['reply-to'] !== undefined ? replyToOf(values['reply-to']) : undefined
    if (values['reply-to'] !== undefined && replyTo === undefined) throw new UsageError(`--reply-to names a line comment or a discussion's comment by its id or its url (…#discussion_r<id>, …#discussioncomment-<id>), not "${values['reply-to']}"`)
    const pictures = await picturesOf(cwd, attach, body)
    const comment = await gitHostAnswer('the comment could not be written', async () => {
      const first = await firstLine(writer, env, cwd, git)
      return writeComment(cwd, number, await withPictures(cwd, body, pictures, gh), first.line, gh, replyTo)
    })
    return { ok: true, ...comment }
  }),

  header: async (args, { cwd, git, env, writer }) => {
    parseCommandArgs(args, {}, 0)
    return { header: (await firstLine(writer, env, cwd, git)).line }
  },

  open: asOpenAgent(async (args, { cwd, gh, git, watch, env, writer, stderr, merged }) => {
    const { values } = parseCommandArgs(args, { branch: { type: 'string' }, fork: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' }, base: { type: 'string' }, merge: { type: 'boolean' }, draft: { type: 'boolean' } }, 0)
    if (values.fork !== undefined && !/^[^/\s]+\/[^/\s]+$/.test(values.fork)) throw new UsageError('--fork names a repository as owner/repo')
    if (!values.title?.trim()) throw new UsageError('--title is required: one line naming what the change does')
    if (values.branch !== undefined && !values.branch.trim()) throw new UsageError('--branch names a branch')
    if (values.base !== undefined && !values.base.trim()) throw new UsageError('--base names a branch')
    // "This does not close #12" would close #12: only a line of its own closes an issue. The title too, which the squashed commit may take.
    const title = closingOnlyOnOwnLines(values.title.trim())
    const body = closingOnlyOnOwnLines(values.body?.trim() ?? '')
    // Opened with what wrote it, as a comment is: the request is posted with a person's account.
    const first = await firstLine(writer, env, cwd, git)
    const outcome = await openRequest(cwd, {
      ...(values.branch ? { branch: values.branch } : {}),
      ...(values.fork ? { fork: values.fork } : {}),
      title: title.text,
      body: [first.line, body.text].filter(Boolean).join('\n\n'),
      ...(values.base ? { base: values.base.trim() } : {}),
      ...(values.merge ? { merge: true } : {}),
      ...(values.draft ? { draft: true } : {}),
      ...(byPerson(env) ? { byPerson: true } : {}),
      gh,
      git,
      watch,
    })
    const changed = [...title.changed, ...body.changed]
    if (outcome.ok && !outcome.existing && changed.length > 0) stderr(`in a sentence, GitHub would close the issue whatever the sentence says, so "issue" was put before its number in: ${changed.join(', ')}. For the pull request to close an issue, its body needs a line of its own: Closes #<number>`)
    if ('request' in outcome && !(outcome.ok && outcome.existing)) await noteOfSession(writer, env, outcome.request, outcome.branch)
    if (!outcome.ok) throw new Refused(outcome, openRefusalLine(cwd, outcome))
    // Merged at once, its checks green already: the project's folder comes up to it, and the plugins close what it closes, as for `merge`.
    if (outcome.merge?.outcome === 'merged') {
      const closed = await landed(cwd, outcome.request.number, { gh, git, merged })
      if (closed.length > 0) return { ...outcome, closed }
    }
    return outcome
  }),

  fork: asOpenAgent(async (args, { cwd, gh, git, stderr }) => {
    parseCommandArgs(args, {}, 0)
    const target = await pushTarget(cwd, { gh, git, point: true })
    if (!target.ok) throw new Refused({ ok: false, reason: 'fork-failed', detail: target.error }, target.error)
    const { fork, behind } = target
    // A clone that is no session's own is not pointed at the fork: said, else its next push goes to the project and is refused (#3121).
    const pushTo = fork !== undefined && (await pushFork(cwd, git))?.toLowerCase() !== fork.toLowerCase() ? `https://github.com/${fork}.git` : undefined
    if (pushTo !== undefined) stderr(`this clone's push address was left as it is, since the clone is not in your session's folder: push with \`git push ${pushTo} <branch>\`, then open the pull request with \`github open --fork ${fork}\``)
    return { ok: true, ...(fork !== undefined ? { fork } : {}), ...(pushTo !== undefined ? { pushTo } : {}), ...(behind !== undefined ? { behind } : {}) }
  }),

  async merge(args, ctx) {
    const { values, positionals } = parseCommandArgs(args, { user: { type: 'string' } }, 1)
    const number = numberArg(positionals[0]!)
    const { cwd, git, watch, env } = ctx
    const gh = await accountGh(values.user, ctx)
    const outcome = await mergeRequest(cwd, number, { gh, watch, ...(byPerson(env) ? { byPerson: true } : {}) })
    if (outcome.outcome === 'refused') throw new Refused({ ok: false, reason: 'merge-refused', number, ...outcome.why }, `pull request ${number} does not merge by itself: ${refusalLine(outcome.why)}`)
    if (outcome.outcome === 'not-open') throw new Refused({ ok: false, reason: 'not-open', number, state: outcome.state }, `pull request ${number} is ${outcome.state.toLowerCase()}, not open`)
    if (outcome.outcome === 'failed') throw new Refused({ ok: false, reason: 'merge-failed', number, detail: outcome.error }, `pull request ${number} could not be landed: ${outcome.error}`)
    // Merged: the project's folder, whose copy this is, comes up to it with the merge, where it can, and the plugins close what it closes.
    const closed = outcome.outcome === 'merged' ? await landed(cwd, number, { gh, git, merged: ctx.merged }) : []
    return { ok: true, number, outcome: outcome.outcome, ...(closed.length > 0 ? { closed } : {}) }
  },

  async 'may-merge'(args, ctx) {
    const { values } = parseCommandArgs(args, { user: { type: 'string' }, base: { type: 'string' } }, 0)
    if (values.base !== undefined && !values.base.trim()) throw new UsageError('--base names a branch')
    const gh = await accountGh(values.user, ctx)
    const home = await homeUrlFor(ctx.cwd, ctx.git)
    if (!home) throw new Refused({ ok: false, reason: 'no-remote' }, 'no origin remote on GitHub')
    const repo = home.slice('https://github.com/'.length)
    const may = await gitHostAnswer(`whether the account may merge into ${repo} could not be read`, () => readMayMerge(repo, values.base?.trim(), ctx.cwd, gh))
    return { ok: true, repo, ...may }
  },

  close: asOpenAgent(async (args, { cwd, gh }) => {
    const number = numberArg(parseCommandArgs(args, {}, 1).positionals[0]!)
    const outcome = await closeRequest(cwd, number, gh)
    if (outcome.outcome === 'not-open') throw new Refused({ ok: false, reason: 'not-open', number, state: outcome.state }, `pull request ${number} is ${outcome.state.toLowerCase()}, not open`)
    if (outcome.outcome === 'failed') throw new Refused({ ok: false, reason: 'close-failed', number, detail: outcome.error }, `pull request ${number} could not be closed: ${outcome.error}`)
    return { ok: true, number, outcome: outcome.outcome }
  }),

  watch: asOpenAgent(async (args, { cwd, gh, git, stderr, env, merged }) => {
    const number = numberArg(parseCommandArgs(args, {}, 1).positionals[0]!)
    const why = await gitHostAnswer(`whether the issues pull request ${number} closes were opened by someone who can write to the project could not be read`, () => mergeRefusal(cwd, number, gh, byPerson(env)))
    if (why !== undefined) throw new Refused({ ok: false, reason: 'merge-refused', number, ...why }, `pull request ${number} does not merge by itself: ${refusalLine(why)}`)
    const outcome = await watchAndMerge(cwd, number, { gh, log: stderr })
    // Merged on green: the project's folder comes up to it, and the plugins close what it closes, as for `merge`.
    const closed = outcome.outcome === 'merged' ? await landed(cwd, number, { gh, git, merged }) : []
    return { ok: outcome.outcome === 'merged', number, ...outcome, ...(closed.length > 0 ? { closed } : {}) }
  }),

  merged: asOpenAgent(async (args, { cwd, gh, git, merged }) => {
    const number = numberArg(parseCommandArgs(args, {}, 1).positionals[0]!)
    const view = await gitHostAnswer(`pull request ${number} could not be read`, () => pullRequestView(cwd, number, gh))
    if (view.state !== 'MERGED') throw new Refused({ ok: false, reason: 'not-merged', number, state: view.state }, `pull request ${number} is ${view.state.toLowerCase()}, not merged`)
    return { ok: true, number, closed: await tellMerged(cwd, view.pullRequest, { git, merged }) }
  }),

  create: asOpenAgent(async (args, { cwd, gh, git }) => {
    const { values } = parseCommandArgs(args, { check: { type: 'boolean' } }, 0)
    const outcome = values.check ? await offerRepository(cwd, { gh, git }) : await createRepository(cwd, { gh, git })
    if (!outcome.ok) throw new Refused(outcome, createRefusalLine(outcome))
    return { ...outcome, name: GIT_HOST_NAME }
  }),

  async home(args, { cwd, git }) {
    parseCommandArgs(args, {}, 0)
    const url = await homeUrlFor(cwd, git)
    if (!url) throw new Refused({ ok: false, reason: 'no-remote' }, 'no origin remote on GitHub')
    return { ok: true, url, name: GIT_HOST_NAME }
  },

  async accounts(args, ctx) {
    const { values } = parseCommandArgs(args, { host: { type: 'string' } }, 0)
    if (values.host !== undefined && values.host.toLowerCase() !== HOST) throw new Refused({ ok: false, reason: 'not-mine', host: values.host }, `this package answers for ${HOST}, not ${values.host}`)
    return { ok: true, ...(await accountsOf(ctx)) }
  },

  async login(args, { cwd, gh, env, login }) {
    parseCommandArgs(args, {}, 0)
    const root = accountsRoot(env)
    const state = await ghState(root, cwd, gh)
    if (!state.installed) throw new Refused({ ok: false, reason: 'not-installed' }, 'gh is not on this computer: run github install first')
    try {
      return { ok: true, ...(await login(root)) }
    } catch (err) {
      const detail = errorMessage(err)
      throw new Refused({ ok: false, reason: 'login-failed', detail }, `gh could not start a login: ${detail}`)
    }
  },

  async 'stop-login'(args, { env, stopLogin }) {
    parseCommandArgs(args, {}, 0)
    stopLogin(accountsRoot(env))
    return { ok: true }
  },

  async install(args, { hasBrew, shell }) {
    parseCommandArgs(args, {}, 0)
    const command = installCommand(await hasBrew())
    if (command === undefined) throw new Refused({ ok: false, reason: 'no-build' }, `GitHub makes no gh for this computer (${process.platform} ${process.arch}): install it by hand, https://cli.github.com`)
    try {
      await shell(command)
    } catch (err) {
      const detail = errorMessage(err)
      throw new Refused({ ok: false, reason: 'install-failed', detail, command }, `gh's install could not be started: ${detail}`)
    }
    return { ok: true, started: true, command }
  },

  async env(args, { cwd, gh, env }) {
    const { values } = parseCommandArgs(args, { user: { type: 'string' } }, 0)
    // No account: a session never falls back on the person's own gh.
    const { login, dir } = await accountNamed(values.user, cwd, gh, env)
    return { ok: true, login, env: sessionEnv(await tokenOf(login, dir, cwd, gh), dir, readFacts(dir), env) }
  },

  async repos(args, { cwd, gh, env }) {
    const { values } = parseCommandArgs(args, { user: { type: 'string' }, owner: { type: 'string' } }, 0)
    if (values.owner !== undefined && !isGithubLogin(values.owner)) throw new Refused({ ok: false, reason: 'no-owner', owner: values.owner }, `${values.owner} is no GitHub user or organization`)
    const { login, dir } = await accountNamed(values.user, cwd, gh, env)
    const owner = values.owner ?? login
    return { ok: true, login, owner, repos: await listRepos(asAccount(gh, dir), cwd, owner) }
  },

  async 'git-config'(args, { cwd, gh, env }) {
    const { values } = parseCommandArgs(args, { user: { type: 'string' } }, 0)
    const { login, dir } = await accountNamed(values.user, cwd, gh, env)
    return { ok: true, login, host: HOST, config: gitConfig(dir) }
  },

  async forget(args, { env }) {
    const login = parseCommandArgs(args, {}, 1).positionals[0]!
    try {
      // Only OpenAgent's copy goes: the token itself goes on working wherever else it is.
      forgetAccount(accountsRoot(env), login, picksPath(env))
    } catch (err) {
      throw new UsageError(errorMessage(err))
    }
    return { ok: true, login }
  },

  people: asOpenAgent(async (args, { cwd, gh }) => {
    const { positionals } = parseCommandArgs(args, {}, 1, MAX_PEOPLE)
    return peopleByEmail(cwd, positionals.filter(email => /^[^\s@]+@[^\s@]+$/.test(email)), gh)
  }),

  async profile(args, { fetch }) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const login = positionals[0]!
    if (!isGithubLogin(login)) throw new Refused({ ok: false, reason: 'no-user', detail: `${login} is no GitHub login` }, `${login} is no GitHub login`)
    const outcome = await publicProfile(login, fetch)
    if (!outcome.ok) throw new Refused(outcome, outcome.detail)
    return outcome
  },
}

/** Why no repository was created, as one line for a person. */
function createRefusalLine(outcome: (CreateOffer | CreateOutcome) & { ok: false }): string {
  switch (outcome.reason) {
    case 'has-remote':
      return 'this project already has an origin remote'
    case 'not-signed-in':
      return `GitHub could not be reached as you: ${outcome.detail}`
    case 'create-failed':
      return `the repository could not be created: ${outcome.detail}`
    case 'not-pushed':
      return `the repository ${outcome.repository} was created and is the project's origin, but the project could not be pushed to it: ${outcome.detail}`
  }
}

/** Why a request was not opened, as one line for a person. */
function openRefusalLine(cwd: string, outcome: OpenOutcome & { ok: false }): string {
  switch (outcome.reason) {
    case 'no-branch':
      return `${cwd} is on no branch; name one with --branch`
    case 'open-failed':
      return `the pull request for ${outcome.branch} could not be opened: ${outcome.detail}`
    case 'conflict':
    case 'not-pushed':
      return `the pull request for ${outcome.branch} was not opened: ${outcome.detail}`
    case 'merge-failed':
      return `pull request ${outcome.request.number} is open, but its merge could not be armed: ${outcome.detail}`
    case 'merge-refused':
      return `pull request ${outcome.request.number} is open, and does not merge by itself: ${refusalLine(outcome)}`
  }
}

function numberArg(arg: string): number {
  const number = Number(arg)
  if (!Number.isInteger(number) || number <= 0) throw new UsageError(`${arg} is not a pull request number`)
  return number
}
