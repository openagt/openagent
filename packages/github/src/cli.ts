import { Refused, UsageError, parseCommandArgs, runCommandLine, helpRows, helpText, type Command, type Failure } from '@openagt/hooks/command'
import { errorMessage, followMerge, nodeGitRunner, projectRoot, sessionsHomeOf, worktreePath } from '@openagt/git-branches'
import { createHooks, loadHandedDown, projectNameOf, repositoryAddress, type GitRunner, type MergedRequest, type RequestMergedArgs } from '@openagt/hooks'
import { projectId } from '@openagt/projects'
import { dashboardUrl } from '@openagt/hooks/secure-address'
import { hasBrew, installCommand, nodeGhRunner, type GhRunner } from './gh.js'
import { listRequests } from './requests.js'
import { failedLogTail, listChecks } from './checks.js'
import { mayWrite, pushTarget } from './fork.js'
import { openRequest, type OpenOutcome } from './open.js'
import { closingOnlyOnOwnLines } from './closing.js'
import { closeRequest, mergeRequest, outsidersIssues, type OutsidersIssue, type WatchStarter } from './merge.js'
import { spawnMergeWatch, watchAndMerge } from './merge-watch.js'
import { GIT_HOST_NAME, homeUrlFor } from './home.js'
import { MAX_PEOPLE, peopleByEmail } from './people.js'
import { createRepository, offerRepository, type CreateOffer, type CreateOutcome } from './create.js'
import { publicProfile, type ProfileFetch } from './profile.js'
import { listRepos } from './repos.js'
import { sessionsPage } from './session-link.js'
import { noteOpened, openedNoteBeside, openedNoteIn, readOpened } from './opened.js'
import { DIARY_ENV, ticketsOfComment, withoutTicketLines, bylineOf, replyToOf, writeComment, editComment, editedOf, writerOf, type Writer } from './comment.js'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { HOST, accountDir, accountsRoot, asAccount, forgetAccount, ghState, gitConfig, installedAccounts, isGithubLogin, loginUnderWay, picksPath, stopLogin, readFacts, runEnv, runsAccount, settleAdded, startLogin, useForRuns, workflowScopeCommand, type LoggingIn } from './accounts.js'
import { jobFiles, jobState, startJob, type JobState } from './job.js'
import { linkClosedTickets, namedInBody, ticketRatings, type RatedTicket } from '@openagt/tickets'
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
 * person's `gh`: inside a run, the account the run was given; elsewhere, the account runs use.
 * With none, they are refused, and say where one is added.
 */

export const USAGE = `usage: github <command>

${helpRows([
  ['requests [--repo <owner/name>] [--branch <b>] [--state open|merged|all] [--since <iso>]', `the project's pull requests, or repository <owner/name>'s with --repo, newest first: number, url, state, title, draft, branch, head, createdAt, mergedAt, mergeCommit`],
  ['checks [--repo <owner/name>]', `the checks of the project's open pull requests, or repository <owner/name>'s with --repo, every one's in one read: [{ url, checks: [{ name, state, startedAt, endedAt, url }] }], state waiting, running, passed, failed or skipped`],
  ['check-log <url>', `the end of the log of the failed GitHub Actions job at <url> (a check's page), its failed steps': { log }, none for a check of another app or a log GitHub no longer has`],
  ['comment --edit <comment> --body <text>', `write a comment of an issue's or a pull request's conversation anew, by its id or its url (…#issuecomment-<id>), as \`comment <number>\` answered it: its text is <text>, opened and marked as a new comment is. An edit reaches nobody by email: for an agent saying how a fix it announced in that comment ended`],
  ['comment <number> --body <text> [--reply-to <comment>]', `post a comment on issue, pull request or discussion <number>: its id and url. With --reply-to, a line comment of pull request <number> by its id or its url (…#discussion_r<id>), a reply in that line comment's thread instead, where its reviewer reads it; or a comment of discussion <number>, by its id or its url (…#discussioncomment-<id>), a reply in that comment's thread, where its writer reads it. It opens with the coding agent's logo, the model and the effort, as the agent's run record says (found through AGENT_DIARY, which its runner sets), else the line 🤖 automated, then each ticket the text names (a line \`Ticket: tickets/<file>\`, then left out of the text) as a link to its page, with its plan's effort and uncertainty (effort=…, uncertainty=…), and a link to the run's session on the dashboard when the run is known, as a pull request's first line; a hidden mark after the text, so github-auto-reply never takes it for a person's`],
  ['header', `the header \`comment\` and \`open\` put on the first line of what they post, for what an agent posts any other way, such as an issue: { header }, the coding agent's logo, the model and the effort, and a link to the run's session on the dashboard. Asks GitHub nothing`],
  ['open [--branch <b>] [--fork <owner/repo>] --title <t> [--body <text>] [--base <b>] [--draft] [--merge]', `open the pull request of branch <b> (default: the current branch; it must be on the remote already), its body opened with the line a comment opens with, then each ticket the body closes (a line \`Closes tickets/<file>\`) as a link to its page on the dashboard, at the address it is reached at (its secure address, else http://localhost:4200), and whether an automation or a person's session started the run, a link to that run; the path in each line \`Closes tickets/<file>\` links that page too; it closes only the issues a line of its own closes (\`Closes #<number>\`): in a sentence, such as "does not close #12", "issue" is put before the number, since GitHub would close it, and stderr says so; an open one is answered as it is; --base names the branch it goes into (default: the repository's default branch); --merge lands it on green, except in an agent's run where it closes an issue opened by someone who cannot write to the project: then it stays open for a person to merge (merge-refused); or where the body rates the uncertainty after the work above 1 (a line \`Uncertainty after the work: <n>/10\`): then it is opened for review, its body ending with why it waits, or a comment saying so on one open already (merge-unsure). At 1 or less it lands, whatever the plan of a ticket it closes says. A body with no such line is refused in a run the scheduler started, before anything is pushed or opened (merge-unrated); in any other agent's run, the plan of each ticket it closes is read instead. An account that cannot write to the project pushes to its fork (\`fork\`), and the request goes from there; --fork names it where the checkout's push address does not. In an agent's run, the request it opens is noted beside the run's log (AGENT_DIARY), so its session lists it, from whichever clone it was opened. Run from the branch's own checkout, clean, the latest of the branch it goes into is merged in and pushed first, so a request is never opened or left conflicting with it; a merge that conflicts is undone, and nothing is opened or pushed (conflict, with its files)`],
  ['fork', `where this checkout pushes, as the account: { fork } when the account cannot write to the project, its fork made or brought up to the project's default branch, and made this checkout's push address, with behind, GitHub's line on why, when it could not be brought up; {} when it pushes to the project itself`],
  ['merge <number> [--user <login>]', `land pull request <number> as the account <login> (default: the account runs use): a draft is marked ready, then the merge is armed as --merge arms it, refused in an agent's run where --merge is, the uncertainty after the work read from its body on GitHub (above 1, with a comment on it saying why it waits)`],
  ['may-merge [--user <login>]', `whether the account <login> (default: the account runs use) may merge into the project, which takes write access on GitHub: { repo, merge }`],
  ['close <number>', 'close pull request <number> without merging it; its branch stays, and it can be reopened on GitHub'],
  ['watch <number>', `wait for pull request <number>'s checks and merge it once they pass, telling the plugins it merged as merge does; what --merge starts where the repository has no auto-merge, and refuses where --merge would`],
  ['merged <number>', `tell the plugins on in the project that pull request <number> merged, as merge tells them, so each closes what it closes (Tickets: the tickets it closes): { closed }; what OpenAgent runs when it sees a request merged otherwise (GitHub's auto-merge, a person on GitHub); a request not merged is refused (not-merged)`],
  ['home', `the project's page on GitHub, from its origin remote`],
  ['profile <login>', `a GitHub user's public profile, read with no login: { login, name, avatar } (a picture's https address); what a person copies into OpenAgent as their own name and picture`],
  ['repos [--user <login>] [--owner <name>]', 'the repositories of <name>, a GitHub user or organization (default: the account itself), as the account <login> (default: the account runs use) sees them, its private ones too: { login, owner, repos: [{ address, url, private, pushedAt, description }] }, the newest pushed first, at most 300'],
  ['people <email>...', `the GitHub accounts behind the project's commit emails: [{ email, login, avatar }], one per email a commit of the repository's is signed with by an account, or that is GitHub's own address for one (at most 20 asked at once); any other email is left out`],
  ['accounts [--host <host>]', `OpenAgent's own GitHub accounts and the one its runs use: { host, name, requestWord, logo, tool, installed, install, accounts: [{ login, runs, ok, avatar, addWorkflowScope? }], loggingIn? }; a host other than github.com is refused (not-mine)`],
  ['use <login>', `OpenAgent's runs use <login> from now on, one of its accounts`],
  ['login', 'add an account to OpenAgent, logged in in the browser: { code, url }, the code typed at url; gh waits on for the yes.'],
  ['stop-login', `give up the login under way: its gh stops waiting, nothing of it is kept. The account is OpenAgent's own: the person's gh, git and keychain stay as they are`],
  ['install', `put gh on this computer with no admin: Homebrew where it is, else GitHub's build into ~/.local/bin; answers once it started, and accounts says installing until it ended, then installFailed if it did`],
  ['env [--user <login>]', 'the environment a run gets to work as <login> (default: the account runs use): { env }, its gh folder, its token for gh and for git, its name on commits; refused (no-account) when OpenAgent has no account'],
  ['git-config [--user <login>]', `the git settings that make git push and fetch as <login> (default: the account runs use), asking gh for its login when git needs it: { login, host, config: [[key, value]] }; no secret in them, so they may be kept in a repository's own config`],
  ['forget <login>', 'OpenAgent forgets <login>; the token is not ended, and goes on working wherever else it is'],
  ['create [--check]', 'create a private repository for a project with no origin, named <account>/<folder>, set it as origin and push; --check only says which repository that would be'],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a failure (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a run of the CLI sees. */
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
   * request for. Else the run record beside the agent's log (`AGENT_DIARY`) says it.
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
  merged: (args: RequestMergedArgs) => Promise<string[]>
}

/** What a run of the CLI may be given instead of the real services: for tests. */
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
      const modules = await loadHandedDown()
      return modules !== undefined ? createHooks(modules).requestMerged(args) : []
    },
  }
}

/** What every command is handed: the services, the directory it runs in, and the stream a person reads. */
interface Context extends Services {
  cwd: string
  stderr: (line: string) => void
}

/**
 * Whether a person asks, not an agent: outside any agent's run, which its runner hands the log
 * of (`AGENT_DIARY`). An agent's request for an issue opened by someone who cannot write to the
 * project never merges by itself; a person's Merge, on the dashboard, is theirs to press.
 */
const byPerson = (env: NodeJS.ProcessEnv): boolean => !env[DIARY_ENV]

/** Why a request does not merge by itself, as the end of a line for a person. */
function outsidersLine(issues: OutsidersIssue[]): string {
  const each = issues.map(issue => `#${issue.number}${issue.by !== undefined ? ` by @${issue.by}` : ''}`)
  return `it closes an issue opened by someone who cannot write to the project (${each.join(', ')}): a person with write access merges it`
}

/**
 * The most uncertainty a pull request may have to merge by itself in an agent's run: the one its
 * body rates after the work ({@link uncertaintyAfterWork}), whatever its tickets' plans say (#2911).
 */
const LOW_UNCERTAINTY = 1

/** The line of a pull request's body that rates the uncertainty after the work, plain, bold or a heading, `<n>` its number. */
const AFTER_WORK_LINE = /^(?:#{1,6} +)?(\*\*)?Uncertainty after the work: (?<n>10|\d)\/10\1[ \t]*$/gm

/** The uncertainty after the work `body` rates, the highest where it rates it twice; nothing when no line of its own says it. */
function uncertaintyAfterWork(body: string): number | undefined {
  const rated = [...body.matchAll(AFTER_WORK_LINE)].map(line => Number(line.groups!['n']))
  return rated.length > 0 ? Math.max(...rated) : undefined
}

/** Whether the scheduler started the run that writes, for a person or not. */
const byScheduler = (writes: Writer | undefined): boolean => writes?.started !== undefined && ('automation' in writes.started || writes.started.scheduled === true)

/** A ticket whose plan rates the uncertainty. */
type UnsureTicket = RatedTicket & { uncertainty: number }

/** What keeps an agent's request from merging by itself: the uncertainty its body rates after the work, or, where it rates none, its tickets whose plans rate it above low. */
type Unsure = { uncertainty: number } | { tickets: UnsureTicket[] }

/**
 * What keeps a request an agent's run merges, of this `body` and closing the tickets `rated`, from
 * merging by itself; nothing when it may. Refused (merge-unrated) when a run the scheduler started
 * rates nothing after the work: its commands ask for that line, and nobody looks before it lands. A
 * session a person started is asked for none: there the tickets' plans say it.
 */
function unsureOf(body: string, rated: readonly RatedTicket[], writes: Writer | undefined): Unsure | undefined {
  const uncertainty = uncertaintyAfterWork(body)
  if (uncertainty !== undefined) return uncertainty > LOW_UNCERTAINTY ? { uncertainty } : undefined
  if (byScheduler(writes)) {
    throw new Refused(
      { ok: false, reason: 'merge-unrated' },
      `not set to merge by itself: in a run the scheduler started, the pull request's body rates the uncertainty after the work, on a line of its own: **Uncertainty after the work: <n>/10**. At ${LOW_UNCERTAINTY} or less it merges once its checks pass, above it waits for a review. Rate the work as it is now, write the line into the body, and ask again`,
    )
  }
  const tickets = rated.filter((ticket): ticket is UnsureTicket => ticket.uncertainty !== undefined && ticket.uncertainty > LOW_UNCERTAINTY)
  return tickets.length > 0 ? { tickets } : undefined
}

/** Why a request waits for a review: the end of a line for a person, and what the request says on GitHub. */
function unsureLine(unsure: Unsure): string {
  const rates =
    'uncertainty' in unsure
      ? `its uncertainty after the work is ${unsure.uncertainty}`
      : `its ticket's plan rates the uncertainty above ${LOW_UNCERTAINTY} (${unsure.tickets.map(ticket => `tickets/${ticket.file} at ${ticket.uncertainty}`).join(', ')})`
  return `${rates}, and only one with low uncertainty, ${LOW_UNCERTAINTY} or less, merges by itself: a person reviews and merges it`
}

/** What a request whose merge is held for its uncertainty says on GitHub. */
const waitsLine = (unsure: Unsure): string => `**Waits for a review:** ${unsureLine(unsure)}.`

/** What writes on GitHub: its {@link Services.writer}, else the run record beside the agent's log. */
async function writing(writer: Writer | undefined, env: NodeJS.ProcessEnv): Promise<Writer | undefined> {
  return writer ?? (await writerOf(env[DIARY_ENV]))
}

/**
 * The first line of a comment or a pull request: what writes it, each ticket of `tickets` a link to
 * the ticket's page with its plan's ratings, and who started the run, a link to the run's page: on the dashboard at the
 * address people reach it at (`dashboardUrl`). A session with no project has its page too, with no
 * tickets: `/session/<id>`. Out of any session, what writes it alone. With the pages of the tickets it links, by file, their ratings, and what writes it.
 */
async function firstLine(writer: Writer | undefined, env: NodeJS.ProcessEnv, cwd: string, git: GitRunner, tickets: Iterable<string> = []): Promise<{ line: string; linked: Map<string, string>; rated: RatedTicket[]; writes: Writer | undefined }> {
  const writes = await writing(writer, env)
  const root = await runsProject(writes, env, cwd, git)
  if (root === undefined) {
    const session = writes?.run !== undefined && (await ofNoProject(env, cwd)) ? `${sessionsPage(await dashboardUrl(env), undefined)}/${encodeURIComponent(writes.run)}` : undefined
    return { line: bylineOf(writes, session !== undefined ? { session } : {}), linked: new Map(), rated: [], writes }
  }
  const project = sessionsPage(await dashboardUrl(env), root)
  const rated = await ticketRatings(root, tickets, git)
  const linked = new Map(rated.map(({ file }) => [file, `${project}/tickets/${encodeURIComponent(file)}`]))
  return {
    line: bylineOf(writes, {
      tickets: rated.map(ticket => ({ ...ticket, url: linked.get(ticket.file)! })),
      ...(writes?.run !== undefined ? { session: `${project}/${encodeURIComponent(writes.run)}` } : {}),
    }),
    linked,
    rated,
    writes,
  }
}

/**
 * The folder of the project the run that writes is in: the one its writer names, else the one
 * whose checkout keeps the agent's log (`AGENT_DIARY`), else the one `cwd` is in. Not `cwd`'s
 * first: a run works in its copies of the repos its project adds beside its own too, and a copy of
 * `vike-react` in a session of the project `vike` is no project's (#2657). Nothing out of a project.
 */
async function runsProject(writes: Writer | undefined, env: NodeJS.ProcessEnv, cwd: string, git: GitRunner): Promise<string | undefined> {
  if (writes?.project !== undefined) return writes.project
  const diary = env[DIARY_ENV]
  const kept = diary !== undefined ? await projectRoot(dirname(diary), git).catch(() => undefined) : undefined
  if (kept !== undefined) return kept
  // A session's own folder, and the copies in it, are no project's.
  if ((await sessionsHomeOf(cwd, env)) !== undefined) return undefined
  return projectRoot(cwd, git).catch(() => undefined)
}

/**
 * Whether the run that writes, in no project, is a session with no project: its log kept in its own
 * folder in the sessions home, or, with no log (a press of the dashboard's), what writes from there.
 */
async function ofNoProject(env: NodeJS.ProcessEnv, cwd: string): Promise<boolean> {
  const diary = env[DIARY_ENV]
  return (await sessionsHomeOf(diary !== undefined ? dirname(diary) : cwd, env)) !== undefined
}

/**
 * A request an agent's run opened, noted beside the run's log (`opened.ts`): wherever it opened it
 * from, a clone outside its session too, the request is the run's (#2664). Not a press of the
 * dashboard's (`writer`), which writes the request on the run's record itself, nor a person's.
 */
async function noteOfRun(writer: Writer | undefined, env: NodeJS.ProcessEnv, request: { number: number; url: string }, branch: string): Promise<void> {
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
 * A request merged: the project's folder comes up to it, and the plugins on in the project are
 * told (`request.merged`), so they close what it closes right then (Tickets: its tickets), not at
 * the next update from the tracker. Neither stops the merge's answer. Answers what they closed.
 */
async function landed(cwd: string, number: number, { gh, git, merged }: Pick<Services, 'gh' | 'git' | 'merged'>): Promise<string[]> {
  await followMerge(await projectRoot(cwd, git), { git, origin: git }).catch(() => false)
  const view = await requestView(cwd, number, gh).catch(() => undefined)
  if (view === undefined) return []
  return tellMerged(cwd, view.request, { git, merged }).catch(() => [])
}

/**
 * Tell the plugins on in the project of `cwd` that `request` merged, as `merged` tells them. Whether
 * a run opened it is what the run noted while it works (`opened.ts`), its record saying it only later.
 */
async function tellMerged(cwd: string, request: MergedRequest, { git, merged }: Pick<Services, 'git' | 'merged'>): Promise<string[]> {
  const root = await projectRoot(cwd, git)
  const remote = await repositoryAddress(root, git)
  const project = { id: projectId(root), name: await projectNameOf(root, git), dir: root, ...(remote !== undefined ? { remote } : {}) }
  return merged({ project, request, openedBy: async run => (await readOpened(openedNoteIn(worktreePath(root, run), run))).some(pr => pr.url === request.url) })
}

/** Request `number` as GitHub says it: how it stands (OPEN, MERGED, CLOSED), and its address and body, which name the tickets it closes. Throws when GitHub cannot say. */
async function requestView(cwd: string, number: number, gh: GhRunner): Promise<{ state: string; request: MergedRequest }> {
  const view = JSON.parse(await gh(['pr', 'view', String(number), '--json', 'state,url,body'], cwd)) as { state?: unknown; url?: unknown; body?: unknown }
  if (typeof view.url !== 'string') throw new Error(`GitHub named no pull request ${number}`)
  return { state: typeof view.state === 'string' ? view.state : '', request: { number, url: view.url, ...(typeof view.body === 'string' ? { body: view.body } : {}) } }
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
  /** The one OpenAgent's runs use. */
  runs: boolean
  /** Whether GitHub still takes its login. */
  ok: boolean
  /** Its token lacks the `workflow` scope (signed in before OpenAgent asked for it): the command that adds it, beside signing in again. */
  addWorkflowScope?: string
  /** Its public picture: an https address. */
  avatar: string
  /** On a machine shared by a team: whose it is, in words ("@brillout's"), whether it is the caller's, and whether its owner shares it. */
  of?: string
  mine?: boolean
  shared?: boolean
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

/** OpenAgent's GitHub accounts, read with gh in `cwd`: each one asked of GitHub, the one runs use, and gh's own state. */
export async function readAccounts(cwd: string, deps: CliDeps = {}): Promise<GithubAccounts> {
  return accountsOf({ ...realServices(), ...deps, cwd, stderr: () => {} })
}

async function accountsOf({ cwd, gh, env, hasBrew, underWay, installing }: Context): Promise<GithubAccounts> {
  const root = accountsRoot(env)
  await settleAdded(root, gh, cwd, undefined, picksPath(env)).catch(() => undefined)
  const state = await ghState(root, cwd, gh)
  const accounts = state.installed ? state.accounts : []
  const runs = runsAccount(accounts, picksPath(env))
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
      runs: a.login === runs,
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
    const { values } = parseCommandArgs(args, { repo: { type: 'string' }, branch: { type: 'string' }, state: { type: 'string' }, since: { type: 'string' } }, 0)
    const state = values.state ?? 'all'
    if (state !== 'open' && state !== 'merged' && state !== 'all') throw new UsageError(`--state is open, merged or all, not ${state}`)
    if (values.repo !== undefined && !/^[^/\s]+\/[^/\s]+$/.test(values.repo)) throw new UsageError('--repo names a repository as owner/name')
    return gitHostAnswer('the pull requests could not be read', () => listRequests(cwd, { ...(values.repo ? { repo: values.repo } : {}), ...(values.branch ? { branch: values.branch } : {}), state, ...(values.since ? { since: values.since } : {}) }, gh))
  }),

  checks: asOpenAgent(async (args, { cwd, gh }) => {
    const { values } = parseCommandArgs(args, { repo: { type: 'string' } }, 0)
    if (values.repo !== undefined && !/^[^/\s]+\/[^/\s]+$/.test(values.repo)) throw new UsageError('--repo names a repository as owner/name')
    return gitHostAnswer('the checks could not be read', () => listChecks(cwd, values.repo, gh))
  }),

  'check-log': asOpenAgent(async (args, { cwd, gh }) => {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const log = await failedLogTail(positionals[0], cwd, gh)
    return log !== undefined ? { log } : {}
  }),

  comment: asOpenAgent(async (args, { cwd, gh, git, env, writer }) => {
    const { values, positionals } = parseCommandArgs(args, { body: { type: 'string' }, 'reply-to': { type: 'string' }, edit: { type: 'string' } }, 0, 1)
    const body = values.body
    if (body === undefined || !body.trim()) throw new UsageError('--body is required: the text of the comment')
    if (values.edit !== undefined) {
      if (positionals.length > 0 || values['reply-to'] !== undefined) throw new UsageError('--edit names the comment itself: no number and no --reply-to with it')
      const id = editedOf(values.edit)
      if (id === undefined) throw new UsageError(`--edit names a comment of an issue or a pull request by its id or its url (…#issuecomment-<id>), not "${values.edit}"`)
      const comment = await gitHostAnswer('the comment could not be edited', async () => {
        const first = await firstLine(writer, env, cwd, git, ticketsOfComment(body))
        return editComment(cwd, id, withoutTicketLines(body, first.linked), first.line, gh)
      })
      return { ok: true, ...comment }
    }
    if (positionals.length === 0) throw new UsageError('expected 1 argument(s), got 0: the number of the issue, pull request or discussion')
    const number = numberArg(positionals[0]!)
    const replyTo = values['reply-to'] !== undefined ? replyToOf(values['reply-to']) : undefined
    if (values['reply-to'] !== undefined && replyTo === undefined) throw new UsageError(`--reply-to names a line comment or a discussion's comment by its id or its url (…#discussion_r<id>, …#discussioncomment-<id>), not "${values['reply-to']}"`)
    const comment = await gitHostAnswer('the comment could not be written', async () => {
      const first = await firstLine(writer, env, cwd, git, ticketsOfComment(body))
      return writeComment(cwd, number, withoutTicketLines(body, first.linked), first.line, gh, replyTo)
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
    const first = await firstLine(writer, env, cwd, git, namedInBody(values.body))
    // In an agent's run, only a request with low uncertainty merges by itself: one above it is opened for review, and says why.
    const held = values.merge && !byPerson(env) ? unsureOf(values.body ?? '', first.rated, first.writes) : undefined
    const outcome = await openRequest(cwd, {
      ...(values.branch ? { branch: values.branch } : {}),
      ...(values.fork ? { fork: values.fork } : {}),
      title: title.text,
      body: [first.line, linkClosedTickets(body.text, first.linked), held !== undefined ? waitsLine(held) : undefined].filter(Boolean).join('\n\n'),
      ...(values.base ? { base: values.base.trim() } : {}),
      ...(values.merge && held === undefined ? { merge: true } : {}),
      ...(values.draft ? { draft: true } : {}),
      ...(byPerson(env) ? { byPerson: true } : {}),
      gh,
      git,
      watch,
    })
    const changed = [...title.changed, ...body.changed]
    if (outcome.ok && !outcome.existing && changed.length > 0) stderr(`in a sentence, GitHub would close the issue whatever the sentence says, so "issue" was put before its number in: ${changed.join(', ')}. For the pull request to close an issue, its body needs a line of its own: Closes #<number>`)
    if ('request' in outcome && !(outcome.ok && outcome.existing)) await noteOfRun(writer, env, outcome.request, outcome.branch)
    if (!outcome.ok) throw new Refused(outcome, openRefusalLine(cwd, outcome))
    if (held !== undefined) {
      // A request open already keeps its body: it says why it waits in a comment.
      if (outcome.existing) await gitHostAnswer(`pull request ${outcome.request.number} could not say why it waits`, () => writeComment(cwd, outcome.request.number, waitsLine(held), first.line, gh))
      throw new Refused({ ok: false, reason: 'merge-unsure', branch: outcome.branch, request: outcome.request, ...held }, `pull request ${outcome.request.number} is open, and does not merge by itself: ${unsureLine(held)}`)
    }
    // Merged at once, its checks green already: the project's folder comes up to it, and the plugins close what it closes, as for `merge`.
    if (outcome.merge?.outcome === 'merged') {
      const closed = await landed(cwd, outcome.request.number, { gh, git, merged })
      if (closed.length > 0) return { ...outcome, closed }
    }
    return outcome
  }),

  fork: asOpenAgent(async (args, { cwd, gh, git }) => {
    parseCommandArgs(args, {}, 0)
    const target = await pushTarget(cwd, { gh, git, point: true })
    if (!target.ok) throw new Refused({ ok: false, reason: 'fork-failed', detail: target.error }, target.error)
    return { ok: true, ...(target.fork !== undefined ? { fork: target.fork } : {}), ...(target.behind !== undefined ? { behind: target.behind } : {}) }
  }),

  async merge(args, ctx) {
    const { values, positionals } = parseCommandArgs(args, { user: { type: 'string' } }, 1)
    const number = numberArg(positionals[0]!)
    const { cwd, git, watch, env, writer } = ctx
    const gh = await accountGh(values.user, ctx)
    if (!byPerson(env)) await holdUnsure(writer, env, cwd, number, gh, git)
    const outcome = await mergeRequest(cwd, number, { gh, watch, ...(byPerson(env) ? { byPerson: true } : {}) })
    if (outcome.outcome === 'refused') throw new Refused({ ok: false, reason: 'merge-refused', number, issues: outcome.issues }, `pull request ${number} does not merge by itself: ${outsidersLine(outcome.issues)}`)
    if (outcome.outcome === 'not-open') throw new Refused({ ok: false, reason: 'not-open', number, state: outcome.state }, `pull request ${number} is ${outcome.state.toLowerCase()}, not open`)
    if (outcome.outcome === 'failed') throw new Refused({ ok: false, reason: 'merge-failed', number, detail: outcome.error }, `pull request ${number} could not be landed: ${outcome.error}`)
    // Merged: the project's folder, whose checkout this is, comes up to it with the merge, where it can, and the plugins close what it closes.
    const closed = outcome.outcome === 'merged' ? await landed(cwd, number, { gh, git, merged: ctx.merged }) : []
    return { ok: true, number, outcome: outcome.outcome, ...(closed.length > 0 ? { closed } : {}) }
  },

  async 'may-merge'(args, ctx) {
    const { values } = parseCommandArgs(args, { user: { type: 'string' } }, 0)
    const gh = await accountGh(values.user, ctx)
    const home = await homeUrlFor(ctx.cwd, ctx.git)
    if (!home) throw new Refused({ ok: false, reason: 'no-remote' }, 'no origin remote on GitHub')
    const repo = home.slice('https://github.com/'.length)
    const merge = await gitHostAnswer(`whether the account may merge into ${repo} could not be read`, () => mayWrite(repo, ctx.cwd, gh))
    return { ok: true, repo, merge }
  },

  close: asOpenAgent(async (args, { cwd, gh }) => {
    const number = numberArg(parseCommandArgs(args, {}, 1).positionals[0]!)
    const outcome = await closeRequest(cwd, number, gh)
    if (outcome.outcome === 'not-open') throw new Refused({ ok: false, reason: 'not-open', number, state: outcome.state }, `pull request ${number} is ${outcome.state.toLowerCase()}, not open`)
    if (outcome.outcome === 'failed') throw new Refused({ ok: false, reason: 'close-failed', number, detail: outcome.error }, `pull request ${number} could not be closed: ${outcome.error}`)
    return { ok: true, number, outcome: outcome.outcome }
  }),

  watch: asOpenAgent(async (args, { cwd, gh, git, stderr, env, writer, merged }) => {
    const number = numberArg(parseCommandArgs(args, {}, 1).positionals[0]!)
    if (!byPerson(env)) {
      await holdUnsure(writer, env, cwd, number, gh, git)
      const issues = await gitHostAnswer(`whether the issues pull request ${number} closes were opened by someone who can write to the project could not be read`, () => outsidersIssues(cwd, number, gh))
      if (issues.length > 0) throw new Refused({ ok: false, reason: 'merge-refused', number, issues }, `pull request ${number} does not merge by itself: ${outsidersLine(issues)}`)
    }
    const outcome = await watchAndMerge(cwd, number, { gh, log: stderr })
    // Merged on green: the project's folder comes up to it, and the plugins close what it closes, as for `merge`.
    const closed = outcome.outcome === 'merged' ? await landed(cwd, number, { gh, git, merged }) : []
    return { ok: outcome.outcome === 'merged', number, ...outcome, ...(closed.length > 0 ? { closed } : {}) }
  }),

  merged: asOpenAgent(async (args, { cwd, gh, git, merged }) => {
    const number = numberArg(parseCommandArgs(args, {}, 1).positionals[0]!)
    const view = await gitHostAnswer(`pull request ${number} could not be read`, () => requestView(cwd, number, gh))
    if (view.state !== 'MERGED') throw new Refused({ ok: false, reason: 'not-merged', number, state: view.state }, `pull request ${number} is ${view.state.toLowerCase()}, not merged`)
    return { ok: true, number, closed: await tellMerged(cwd, view.request, { git, merged }) }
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

  async use(args, { cwd, gh, env }) {
    const login = parseCommandArgs(args, {}, 1).positionals[0]!
    const accounts = await installedAccounts(accountsRoot(env), cwd, gh)
    try {
      useForRuns(login, accounts, picksPath(env))
    } catch (err) {
      throw new Refused({ ok: false, reason: 'no-account', login }, errorMessage(err))
    }
    return { ok: true, login }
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
    // No account: a run never falls back on the person's own gh.
    const { login, dir } = await accountNamed(values.user, cwd, gh, env)
    return { ok: true, login, env: runEnv(await tokenOf(login, dir, cwd, gh), dir, readFacts(dir), env) }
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
    case 'not-logged-in':
      return `GitHub could not be reached as you: ${outcome.detail}`
    case 'create-failed':
      return `the repository could not be created: ${outcome.detail}`
  }
}

/**
 * In an agent's run, a request with more than low uncertainty, as its body on GitHub says it, merges
 * not by itself: refused (merge-unsure), the request saying why in a comment, as `open --merge` says it.
 */
async function holdUnsure(writer: Writer | undefined, env: NodeJS.ProcessEnv, cwd: string, number: number, gh: GhRunner, git: GitRunner): Promise<void> {
  const { body, rated, writes } = await gitHostAnswer(`how uncertain pull request ${number} is could not be read`, async () => {
    const view = JSON.parse(await gh(['pr', 'view', String(number), '--json', 'body'], cwd)) as { body?: unknown }
    const body = typeof view.body === 'string' ? view.body : ''
    const named = namedInBody(body)
    const writes = await writing(writer, env)
    const root = named.size > 0 ? await runsProject(writes, env, cwd, git) : undefined
    return { body, rated: root !== undefined ? await ticketRatings(root, named, git) : [], writes }
  })
  const held = unsureOf(body, rated, writes)
  if (held === undefined) return
  const first = await firstLine(writer, env, cwd, git)
  await gitHostAnswer(`pull request ${number} could not say why it waits`, () => writeComment(cwd, number, waitsLine(held), first.line, gh))
  throw new Refused({ ok: false, reason: 'merge-unsure', number, ...held }, `pull request ${number} does not merge by itself: ${unsureLine(held)}`)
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
      return `pull request ${outcome.request.number} is open, and does not merge by itself: ${outsidersLine(outcome.issues)}`
  }
}

function numberArg(arg: string): number {
  const number = Number(arg)
  if (!Number.isInteger(number) || number <= 0) throw new UsageError(`${arg} is not a pull request number`)
  return number
}
