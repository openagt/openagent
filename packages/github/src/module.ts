import { realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { COPY_READY_ENV, copyStart, errorMessage, forkBehindLine, foundCopies, localBranches, nodeGitRunner, sessionFolder, worktreePath } from '@openagt/git-branches'
import { COMPUTER, anyOwner, callerNow, sameLogin, sessionsHome, remoteHostOf, defineModule, RunOrder, runName, worksInFolder, type AppContext, type AttentionItem, type GitAccess, type GitRunner, type ModuleDefinition, type PullRequest, type PullRequestCheck, type PullRequestRead, type RunAccount, type RunSummary, type RunContext } from '@openagt/hooks'
import { cachedChecks, cachedOpenPrs, cachedPrStates, checksRead, keepMerged, mergeLookup, onPrMerged, openedByAccount, readNamed, requestsRead, runRequestsOpen, type GitHostRequest, type OpenPr } from './pulls.js'

export type { OpenPr } from './pulls.js'
import { HOST, accountLogins, accountsRoot, readFacts, runEnv } from './accounts.js'
import { agentsOf, defaultLogin, loginsFor, ownLoginsFor, teamLogin } from './team.js'
import { nodeGhRunner } from './gh.js'
import { homeUrlFor } from './home.js'
import { keptForksIn, needsWorkflowScope, pushTarget, type PushTarget } from './fork.js'
import { ADD_ACCOUNT } from './ids.js'
import { cliAnswer, githubAccounts, hostAccounts } from './host-accounts.js'
import { keptPeople, type GitHubPerson } from './people.js'
import type { GithubAccounts } from './cli.js'
import { listRequests, mergedSince as mergedSinceOn } from './requests.js'
import { branchesWorked } from './left-branches.js'
import { keptByCopy } from './copy-requests.js'
import { isRequestOf, openedNoteIn, readOpened } from './opened.js'
import { pushAsAccount } from './publish.js'
import { nameHumans } from './co-authors.js'
import { tellHeader } from './session-link.js'
import { NO_ACCOUNT, accountNamed, tokenOf } from './working-account.js'

/**
 * github, the module (#2394): the account a run works as on GitHub, first of its steps, and the
 * pull request its branch has, read back once the branch is, into the run's facts
 * (`RunFacts.github`), which the run's record keeps; and its accounts outside a run
 * (`account.access`): the one git work goes as on GitHub (a push or a fetch a person's press
 * makes), where a person's push goes (its fork, for an account that cannot write to the project),
 * whether a run could work as one before it starts, and the people GitHub knows behind a
 * project's commit emails. Its skill, with the command it teaches, is in
 * every run of a project on GitHub: its text says the project's pull requests are there, which is
 * wrong anywhere else.
 */

/** One of OpenAgent's GitHub accounts, as a run works as it: its login, and what the run's environment gets for it. */
export interface WorkingAs {
  login: string
  env: Record<string, string>
}

/** What the module works with; the real one when absent. */
export interface GithubDeps {
  /** The newest pull request whose head is `branch` in the project at `dir`, open or closed, with its head commit; none when there is none, or GitHub cannot say. */
  requestOfBranch?: (dir: string, branch: string) => Promise<(PullRequest & { head?: string }) | undefined>
  /** The pull request `number` of the project at `dir`, with its head commit; none when GitHub cannot say. */
  requestNumbered?: (dir: string, number: number) => Promise<(PullRequest & { head?: string }) | undefined>
  /** The pull requests of the project at `dir` opened at or after `since` from any of `branches`, by `author` when one is given, oldest first, each with its branch; none where GitHub cannot say. */
  requestsOpened?: (dir: string, query: { branches: readonly string[]; since: string; author?: string }) => Promise<(PullRequest & { branch?: string })[]>
  /** The branches the run `runId` worked on since a time, its checkout at `dir` (`left-branches.ts`). */
  branchesWorked?: (dir: string, since: string, runId: string) => Promise<string[]>
  /** Whether the repository at `dir` is on GitHub. */
  onGithub?: (dir: string) => Promise<boolean>
  /** OpenAgent's account `user`, else the one runs use, as a run in the repository at `dir` works as it, its commits made in `commitsIn`; throws when OpenAgent has no such account. */
  workAs?: (dir: string, user: string | undefined, commitsIn: CommitsIn) => Promise<WorkingAs>
  /** How git outside a run reaches a repository on GitHub: as the account runs use; none when OpenAgent has none. */
  reach?: () => Promise<GitAccess | undefined>
  /** Where the checkout at `cwd` pushes as the account in `env`, its fork made ready where the account cannot write to the project (`fork.ts`): a run's, and a person's Publish branch. */
  pushTarget?: (cwd: string, env: Record<string, string>) => Promise<PushTarget>
  /** OpenAgent's GitHub accounts and gh's own state, as the Accounts page lists them. */
  accounts?: () => Promise<Pick<GithubAccounts, 'installed' | 'accounts'>>
  /** The open pull requests of the project at `dir`; throws where GitHub cannot say. */
  openRequests?: (dir: string) => Promise<OpenPr[]>
  /** The open requests the runs' records name that the listing (`openRequests`) does not have yet (`runRequestsOpen`). */
  runRequests?: (dir: string, runs: readonly RunSummary[], listed: readonly OpenPr[]) => Promise<OpenPr[]>
  /** The logins of OpenAgent's own GitHub accounts on this machine that are the person's: a request of no run waits on them only when one of these opened it. */
  agentLogins?: () => Promise<string[]>
  /** Read how every recent request of the project at `dir` stands. */
  requestStates?: (dir: string) => Promise<unknown>
  /** Read the requests at `urls`, which the runs of the project at `where.cwd` name, that its listing does not have ({@link readNamed}). */
  namedRequests?: (urls: readonly string[], where: { cwd: string }, told: () => void) => Promise<void>
  /** The checks and the conflict of the open request at `url`, as the last read of them said ({@link checksRead}). */
  standing?: Standing
  /** Read the checks of every open request of the project at `dir`. */
  requestChecks?: (dir: string, repo: undefined, options: { told: (prs: PullRequestRead[]) => void }) => Promise<unknown>
  /** What a run, its git and gh asked in `dir`, gets to work as OpenAgent's account `login`, else the one runs use; in words why not. */
  runAs?: (dir: string, login: string | undefined) => Promise<RunAccount | { ok: false; error: string }>
  /** The GitHub accounts behind these commit emails of the repository at `dir`. */
  people?: (dir: string, emails: readonly string[]) => Promise<GitHubPerson[]>
  /** Whose agent an account is, by its login ({@link agentsOf}). */
  agentsOf?: () => Promise<(login: string) => string | undefined>
  /** Who is told of each request a read here finds merged, with the folder it was read in ({@link onPrMerged}); the answer stops it. */
  merges?: (listener: (dir: string, request: GitHostRequest) => void) => () => void
  /** Tell the plugins on in the project at `dir` that its pull request `number` merged, so each closes what it closes. */
  tellMerged?: (dir: string, number: number) => Promise<unknown>
  /** The pull requests of the project at `dir` merged at or after `since`, an ISO time, each with when it merged; throws where GitHub cannot say. */
  mergedSince?: (dir: string, since: string) => Promise<{ number: number; mergedAt?: string }[]>
  now?: () => number
}

/**
 * Where this computer's app keeps, in its own scope, until when it watched for merges: `{ "until": <ISO time> }`. The
 * pull requests merged after it, while the app was off, are told when it starts again.
 */
export const MERGES_WATCHED = 'github/merges-watched.json'

/** Until when this computer's app watched for merges, as it kept it; none before it first started. */
async function watchedUntil(app: AppContext): Promise<number | undefined> {
  const text = await app.store.read(COMPUTER, MERGES_WATCHED).catch(() => undefined)
  if (text === undefined) return undefined
  try {
    const until = Date.parse((JSON.parse(text) as { until?: unknown }).until as string)
    return Number.isNaN(until) ? undefined : until
  } catch {
    return undefined
  }
}

/** Keep that this computer's app watched for merges until `at`. */
async function keepWatched(app: AppContext, at: number): Promise<void> {
  await app.store.save(COMPUTER, { [MERGES_WATCHED]: `${JSON.stringify({ until: new Date(at).toISOString() })}\n` })
}

/** Where this computer's app keeps, in its own scope, the pull requests sessions name that it read merged by their number, by address: they stay merged, so they are not asked again after a restart. */
export const MERGED_REQUESTS = 'github/merged-requests.json'

/** The pull requests kept merged, by address, off the file's text; none where it cannot be read. */
function parseKept(text: string | undefined): Record<string, GitHostRequest> {
  try {
    const kept = JSON.parse(text ?? '{}') as unknown
    return typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? (kept as Record<string, GitHostRequest>) : {}
  } catch {
    return {}
  }
}

/** Take in the pull requests this computer's app kept merged, and keep each one a session names that is read merged from now on, until the answer is called. */
async function keepMergedIn(app: AppContext): Promise<() => void> {
  const kept = parseKept(await app.store.read(COMPUTER, MERGED_REQUESTS).catch(() => undefined))
  return keepMerged(Object.values(kept), merged =>
    app.store.save(COMPUTER, async files => ({
      [MERGED_REQUESTS]: `${JSON.stringify({ ...parseKept(await files.read(MERGED_REQUESTS)), ...Object.fromEntries(merged.map(request => [request.url, request])) })}\n`,
    })),
  )
}

/** Where a run's commits are made, and go as its account: its project's repository, or a session's own folder, with the copies of its repos. */
export type CommitsIn = { project?: string; session: string }

/** The GitHub accounts behind a repository's commit emails, kept a day: `github people` in this process. */
const githubPeople = keptPeople(async (dir, emails) => {
  const said = await cliAnswer(['people', ...emails], dir)
  if (!said.ok) throw new Error(said.error)
  return said.output as GitHubPerson[]
})

export function githubModule(deps: GithubDeps = {}): ModuleDefinition {
  const requestOfBranch = deps.requestOfBranch ?? branchRequest
  const requestNumbered = deps.requestNumbered ?? numberedRequest
  const requestsOpened = deps.requestsOpened ?? requestsOpenedOn
  const leftOf = deps.branchesWorked ?? branchesWorked
  // When each run's agent started, in this process: the requests it opens are the ones opened since.
  const started = new WeakMap<RunContext, string>()
  const onGithub = deps.onGithub ?? (async (dir: string) => (await homeUrlFor(dir).catch(() => undefined)) !== undefined)
  const workAs = deps.workAs ?? openagentAccount
  // The account's fork is kept in its folder from one session to the next (`KeptForks`): the person's own login has none.
  const forkFor = deps.pushTarget ?? ((cwd: string, env: Record<string, string>) => pushTarget(cwd, { env, git: nodeGitRunner(env), point: true, ...(env['GH_CONFIG_DIR'] ? { kept: keptForksIn(env['GH_CONFIG_DIR']) } : {}) }))
  const reach = deps.reach ?? runsAccountAccess
  const accounts = deps.accounts ?? githubAccounts
  const runAs = deps.runAs ?? accountEnv
  const people = deps.people ?? githubPeople
  const whoseAgent = deps.agentsOf ?? agentsOf
  const agentLogins = deps.agentLogins ?? (async () => ownLoginsFor(callerNow(), accountLogins(accountsRoot(process.env))))
  /** The requests the run's agent opened on the other branches it worked on since it started: a session sent one task after another opens one on each. */
  const left = (ctx: RunContext) => async (dir: string, branch: string): Promise<PullRequest[]> => {
    const since = started.get(ctx)
    if (since === undefined || ctx.workspace === undefined) return []
    const branches = (await leftOf(ctx.workspace, since, ctx.id).catch(() => [])).filter(name => name !== branch)
    if (branches.length === 0) return []
    const author = ctx.facts.github?.account
    return (await requestsOpened(dir, { branches, since, ...(author !== undefined ? { author } : {}) }).catch(() => [])).map(({ number, url }) => ({ number, url }))
  }
  /** The requests the run's agent opened since it started from any branch of its copy at `dir`: a copy is the session's alone, and a second branch made in it (`branches create`) is the agent's (#2577). */
  const openedInCopy = (ctx: RunContext) => async (dir: string): Promise<(PullRequest & { branch?: string })[]> => {
    const since = started.get(ctx)
    if (since === undefined) return []
    const branches = await localBranches(dir)
    if (branches.length === 0) return []
    const author = ctx.facts.github?.account
    return requestsOpened(dir, { branches, since, ...(author !== undefined ? { author } : {}) }).catch(() => [])
  }
  const merges = deps.merges ?? onPrMerged
  const tellMerged = deps.tellMerged ?? ((dir: string, number: number) => cliAnswer(['merged', String(number)], dir))
  const mergedSince = deps.mergedSince ?? ((dir: string, since: string) => mergedSinceOn(dir, since))
  const now = deps.now ?? Date.now
  let stopMerges: (() => void) | undefined
  let stopKeeping: (() => void) | undefined
  // The app the module was started in, and whether it told every merge made while it was off: only then is the time it stops kept.
  let watching: { app: AppContext; caughtUp: boolean } | undefined
  /**
   * Tell the plugins of every pull request of the app's projects on GitHub merged after `from`, when the app last watched,
   * and before `to`, when it started watching again; then keep `to`. A project GitHub cannot answer for keeps the old time,
   * so the next start tells them again: a plugin told twice closes nothing more.
   */
  const catchUp = async (app: AppContext, to: number, kept: { caughtUp: boolean }): Promise<void> => {
    const from = await watchedUntil(app)
    let told = true
    if (from !== undefined) {
      const projects = await app.projects().catch(() => undefined)
      if (projects === undefined) return
      for (const project of projects) {
        if (!(await onGithub(project.dir))) continue
        try {
          for (const { number, mergedAt } of await mergedSince(project.dir, new Date(from).toISOString())) {
            if (mergedAt === undefined || Date.parse(mergedAt) < to) await tellMerged(project.dir, number)
          }
        } catch {
          told = false
        }
      }
    }
    if (!told) return
    await keepWatched(app, to)
    kept.caughtUp = true
  }
  return defineModule({
    name: 'github',
    hooks: {
      // A pull request merged on GitHub, not by a press here (GitHub's auto-merge, which Merge PR arms, a person there): the plugins
      // are told the moment a read here sees it (`pullRequest.merged`), as Merge PR tells them, and close what it closes.
      // One merged while the app was off is told as it starts, from the time it kept as it stopped; one merged before that
      // is not, or every pull request the first listing finds merged would be told again.
      'app.lifecycle': {
        started: async app => {
          const since = now()
          stopMerges?.()
          stopMerges = merges((dir, pullRequest) => {
            if (pullRequest.mergedAt !== undefined && Date.parse(pullRequest.mergedAt) >= since) void tellMerged(dir, pullRequest.number).catch(() => {})
          })
          watching = { app, caughtUp: false }
          void catchUp(app, since, watching).catch(() => {})
          stopKeeping?.()
          stopKeeping = await keepMergedIn(app)
        },
        stopping: async () => {
          stopMerges?.()
          stopMerges = undefined
          stopKeeping?.()
          stopKeeping = undefined
          const stopped = watching
          watching = undefined
          if (stopped?.caughtUp) await keepWatched(stopped.app, now()).catch(() => {})
        },
      },
      'account.access': {
        git: async remote => (remoteHostOf(remote) === HOST ? reach() : undefined),
        hosts: hostAccounts,
        mergeCommit: async (dir, branch, number) => ((await onGithub(dir)) ? mergeLookup(dir, branch, number) : undefined),
        // A session with no project is asked in the person's home folder: its folder is on no host, and the sessions home is not made before its first session.
        runAs: async (dir, login) => (dir === undefined ? runAs(homedir(), login) : (await onGithub(dir)) ? runAs(dir, login) : undefined),
        people: async (dir, emails) => {
          if (!(await onGithub(dir))) return undefined
          // Whose agent an account is may change at any press in Settings › Accounts: read each time, never kept with what GitHub said.
          const [known, ownerOf] = await Promise.all([people(dir, emails), whoseAgent()])
          return known.map(person => {
            const agentOf = ownerOf(person.login)
            return agentOf !== undefined ? { ...person, agentOf } : person
          })
        },
        // A person's Publish branch: where Open PR pushes, the account's fork where it cannot write to the project (publish.ts).
        push: async (dir, branch) => {
          if (!(await onGithub(dir))) return undefined
          const access = await reach()
          if (!access) return { ok: false, error: 'OpenAgent has no account to push this branch as: add one in Settings › Accounts.' }
          return pushAsAccount(dir, branch, nodeGitRunner(access.env), cwd => forkFor(cwd, access.env))
        },
      },
      'app.attention': async (args, app) => {
        // No project: the sessions that have none. A request one opened from its copy of a project waits as that session's, as a project's session's does.
        if (args.project === undefined) {
          const [missing, runs] = await Promise.all([accounts(), app.runs().catch(() => [])])
          return [...accountsMissing(missing), ...copyRequestsWaiting(runs, requestsRead())]
        }
        if (!(await onGithub(args.project.dir))) return []
        // Asked about the run a box would start: with no account of OpenAgent's, what stops it, with its press, and nothing else,
        // A run that works in the project's folder publishes nothing, and needs none. Nothing else is said then,
        // since the project's requests are read as one of its accounts: those reads would refuse, and take the step down with them.
        const toStart = args.options === undefined || worksInFolder(args.options) ? [] : await accounts().then(read => runAccountMissing(args.options?.github?.account, read), (): AttentionItem[] => [])
        if (toStart.length > 0) return toStart
        // Every request of the project read with them, whatever its state: the lists mark a run whose request merged.
        // Runs that cannot be listed tell no request apart: each is still said, as the project's.
        const [open, runs, agents] = await Promise.all([
          (deps.openRequests ?? cachedOpenPrs)(args.project.dir),
          app.runs(args.project).catch(() => []),
          agentLogins().catch((): string[] => []),
          (deps.requestStates ?? cachedPrStates)(args.project.dir).catch(() => undefined),
          // Every open request's checks and conflicts, in one read, on every page: the marks beside their numbers fill as they end.
          // A read that lands after this answer (a push moved a branch) tells the lists itself.
          (deps.requestChecks ?? cachedChecks)(args.project.dir, undefined, { told: prs => args.pullRequestsRead?.(prs) }),
        ])
        // The runs' requests older than the project's listing are read by their numbers, behind this answer: the lists are told once they are.
        void (deps.namedRequests ?? readNamed)(runs.flatMap(run => [...(run.pr ? [run.pr] : []), ...(run.earlierPrs ?? [])].map(pr => pr.url)), { cwd: args.project.dir }, () => args.pullRequestsRead?.(requestsRead()))
        // A request a run just opened, which the listing does not have yet, is said as its page says it.
        const opened = await (deps.runRequests ?? runRequestsOpen)(args.project.dir, runs, open).catch((): OpenPr[] => [])
        const all = [...open, ...opened]
        const items = [...requestsWaiting(all, runs, agents, await leftByWorkingRuns(all, runs, leftOf), deps.standing ?? checksRead), ...copyRequestsWaiting(runs, requestsRead())]
        args.pullRequestsRead?.([...requestsRead(), ...open.map(pr => ({ url: pr.url, number: pr.number, state: pr.isDraft ? ('draft' as const) : ('open' as const), title: pr.title, ...(pr.headRefName !== undefined ? { branch: pr.headRefName } : {}) }))])
        return items
      },
      // A session with no project too: it works on GitHub in its copies of repos (its pull requests, their comments) as a project's session does in its checkout.
      'run.skills': async ({ project }) => (!project || (await onGithub(project.dir)) ? [{ name: 'github', dir: new URL('../', import.meta.url), command: 'github' }] : []),
      'run.step': [
        { order: RunOrder.ACCOUNTS, name: "work as the run's account", run: ctx => workAsAccount(ctx, onGithub, workAs) },
        { order: RunOrder.WORKSPACE + 50, name: "push to the account's fork where it cannot write to the project, from its checkout and its copies of repos", run: ctx => pushToFork(ctx, onGithub, forkFor) },
        { order: RunOrder.CONTEXT, name: 'tell the agent to name the humans in its commits', run: nameHumans },
        { order: RunOrder.CONTEXT, name: 'tell the agent to open what it posts with its header', run: tellHeader },
        { order: RunOrder.RUN - 1, name: 'note when the agent starts', run: ctx => void started.set(ctx, new Date().toISOString()) },
        { order: RunOrder.RECORD - 10, name: 'read the pull request back', run: ctx => readRequest(ctx, requestOfBranch, requestNumbered, left(ctx), openedInCopy(ctx)) },
      ],
    },
  })
}

export default githubModule()

/** What `github env` gives a run in `dir` to work as `login`, else as the account runs use: in this process, as an agent would run it. */
async function accountEnv(dir: string, login: string | undefined): Promise<RunAccount | { ok: false; error: string }> {
  const said = await cliAnswer(['env', ...(login !== undefined ? ['--user', login] : [])], dir)
  if (!said.ok) return said
  const { env, login: named } = (said.output ?? {}) as { env?: Record<string, string>; login?: string }
  return { ok: true, login: named ?? '', env: env ?? {} }
}

/** OpenAgent's account `user`, else the one runs use, with the token GitHub said is its own, and its name on the commits made in `commitsIn`. */
async function openagentAccount(dir: string, user: string | undefined, commitsIn: CommitsIn): Promise<WorkingAs> {
  const gh = nodeGhRunner()
  const { login, dir: home } = await accountNamed(user, dir, gh, process.env)
  return { login, env: runEnv(await tokenOf(login, home, dir, gh), home, readFacts(home), process.env, await gitDirsOf(commitsIn)) }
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

/**
 * The git directories of `commitsIn`, as git's `gitdir:` matches them, by their real path: a
 * project's own (its common directory, its main checkout's) and its worktrees' (in it), the run's
 * among them; and every repository in the session's folder, where its copies of repos are. A repository elsewhere, such as one a
 * test makes in the temporary folder, is not among them, and commits as its own config says.
 */
export async function gitDirsOf(commitsIn: CommitsIn): Promise<string[]> {
  const session = [`${realPath(sessionFolder(sessionsHome(), commitsIn.session))}/**`]
  if (commitsIn.project === undefined) return session
  const common = realpathSync((await nodeGitRunner()(['rev-parse', '--path-format=absolute', '--git-common-dir'], commitsIn.project)).trim())
  return [common, `${common}/**`, ...session]
}

/** `path` with its links resolved, as far as it exists: a session's folder is made after its account is picked. */
function realPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(realPath(parent), basename(path))
  }
}

/**
 * A run told to publish (its Auto level is a branch, a pull request or a merge) whose account cannot write to the project
 * pushes to the account's fork, made ready now: the session of vikejs/vike as brillout-agent pushed to the project, was
 * refused, and ended with no pull request. Its checkout pushes there from here on, and its pull request goes from there.
 * Where that could not be settled (GitHub not reached, a fork that cannot be made ready), the run is told what failed; its
 * push then says why. So do its copies of repos on GitHub, the ones made as it starts, and the ones its agent brings in
 * later (`branches add`, made ready with `github fork` as they are copied in): a session started with "Any projects" that
 * copied vike in pushed to vikejs/vike, and was refused.
 */
async function pushToFork(ctx: RunContext, onGithub: (dir: string) => Promise<boolean>, forkFor: (cwd: string, env: Record<string, string>) => Promise<PushTarget>): Promise<void> {
  const publish = ctx.options.publish
  if (publish !== 'branch' && publish !== 'pr' && publish !== 'merge') return
  // A project its agent brings in later (`branches add`) is made ready the same way, as it is copied in, before the agent works in it.
  ctx.env[COPY_READY_ENV] = JSON.stringify([[process.execPath, GITHUB_BIN, 'fork']])
  if (ctx.project && ctx.workspace && (await onGithub(ctx.project.dir))) tellWhereTo(ctx, await forkFor(ctx.workspace, { ...ctx.env }))
  // Its copies of repos are checkouts of its own as well: a session started with "Any projects" works in them alone.
  const copies = ctx.facts['git-branches']?.copies
  for (const copy of copies?.made ?? []) {
    const dir = join(copies!.folder, copy.name)
    if (await onGithub(dir)) tellWhereTo(ctx, await forkFor(dir, { ...ctx.env }), copy.name)
  }
}

/** The agent is told, with its prompt, where its branch goes, or why it cannot go to a fork: of the project's checkout, or of its copy `copy`. */
function tellWhereTo(ctx: RunContext, target: PushTarget, copy?: string): void {
  const its = copy !== undefined ? `${copy}, your copy of a repo` : 'this project'
  if (!target.ok) ctx.context.push({ text: `Where your pushes ${copy !== undefined ? `from ${copy} ` : ''}go could not be settled: ${target.error}.` })
  else if (target.fork !== undefined) {
    ctx.context.push({ text: `Your GitHub account cannot write to ${its}: your pushes ${copy !== undefined ? 'from it ' : ''}go to its fork ${target.fork}, and your pull request goes from there into the ${copy !== undefined ? 'repository' : 'project'}.` })
    // A fork left behind: said with why, its push refused until it is brought up.
    if (target.behind !== undefined) ctx.context.push({ text: needsWorkflowScope(target.behind) ? `Your push to it will be refused: ${forkBehindLine(target.fork, ctx.env['GH_CONFIG_DIR'])}.` : `The fork could not be brought up to the ${copy !== undefined ? 'repository' : 'project'}: ${target.behind}.` })
  }
}

/** This package's command, beside `dist/`: what a copy brought in later is made ready with. */
const GITHUB_BIN = fileURLToPath(new URL('../bin/github', import.meta.url))

/**
 * The run works as one of OpenAgent's GitHub accounts, never the person's own login: the one
 * picked for it (`options.github.account`, that of a profile picked for it among them), else the
 * one the Default profile names, else the account runs use. What its
 * environment gets for it is the run's from here on, its agent's and its own git's, and its login
 * goes on its record. The repository that decides is the project's: a project on no GitHub
 * repository works as no account of this module's, and one picked an account there is refused. A
 * session with no project works as its account whatever its repos, and with none: its folder is on
 * no host, and it may reach GitHub all the same (a clone, a new repository, the person's pull
 * requests). With no account picked and none OpenAgent has, such a session goes on as no account:
 * it may need none. An account picked for the run that cannot be worked as is refused, rather than
 * run as someone else; the Default profile's that this computer no longer has gives way to the
 * account runs use.
 */
async function workAsAccount(ctx: RunContext, onGithub: (dir: string) => Promise<boolean>, workAs: NonNullable<GithubDeps['workAs']>): Promise<void> {
  const picked = ctx.options.github?.account
  if (ctx.project && !(await onGithub(ctx.project.dir))) {
    if (picked !== undefined) throw new Error(`This session works as @${picked} on GitHub, and it works in no repository on GitHub.`)
    return
  }
  // A session's own folder is made after its account is picked: gh is asked in the person's home folder.
  const dir = ctx.project?.dir ?? homedir()
  const commitsIn: CommitsIn = { ...(ctx.project ? { project: ctx.project.dir } : {}), session: ctx.id }
  const kept = picked === undefined ? await defaultLogin(ctx.settings) : undefined
  // On a machine shared by a team, the run works as an account of its person's, or a shared one (team.ts): never someone else's,
  // but the account a call on GitHub named, which may be another teammate's (`calledAs` chose it). A guest's run goes on as
  // the machine's own does.
  const caller = ctx.options.caller
  if (caller && !caller.guest) {
    const all = accountLogins(accountsRoot(process.env))
    if (picked !== undefined && ctx.options.github?.calledOn !== undefined) {
      const called = all.find(login => sameLogin(login, picked))
      if (called === undefined) throw new Error(`This session works as @${picked} on GitHub, the account its call named, and this computer no longer has it.`)
      const working = await workAs(dir, called, commitsIn)
      Object.assign(ctx.env, working.env)
      ctx.facts.github = { ...ctx.facts.github, account: working.login }
      return
    }
    const keptOk = kept !== undefined && loginsFor(caller, all).includes(kept) ? kept : undefined
    const login = teamLogin(caller, picked ?? keptOk, all)
    if (login === undefined) {
      if (!ctx.project) return
      throw new Error(`You have no GitHub account on this computer: add yours in Settings › Accounts, or ask ${anyOwner(caller.owners)} to share one.`)
    }
    const working = await workAs(dir, login, commitsIn)
    // Its commits are the account's, as with no team: the person who asked did not write them.
    Object.assign(ctx.env, working.env)
    ctx.facts.github = { ...ctx.facts.github, account: working.login }
    return
  }
  let working: WorkingAs
  try {
    working = await workAs(dir, picked ?? kept, commitsIn).catch(err => (kept !== undefined ? workAs(dir, undefined, commitsIn) : Promise.reject(err)))
  } catch (err) {
    // One that works in the project's folder publishes nothing, so it needs no account: it goes on as the person's own git does.
    if ((!ctx.project || worksInFolder(ctx.options)) && picked === undefined) return
    throw new Error(picked !== undefined ? `This session works as @${picked} on GitHub, and it cannot be used here: ${errorMessage(err)}` : errorMessage(err))
  }
  Object.assign(ctx.env, working.env)
  ctx.facts.github = { ...ctx.facts.github, account: working.login }
}

/** The id of the onboarding card's step that connects GitHub: the item about the run to start that says it again names it. */
const ACCOUNT_STEP = 'no-account'

/**
 * What runs need on GitHub, as the onboarding card says it: gh, an account of OpenAgent's own, or a login GitHub still takes. Its fix is the dialog
 * that adds an account, which installs gh first where it is missing.
 */
export function accountsMissing({ installed, accounts }: Pick<GithubAccounts, 'installed' | 'accounts'>): AttentionItem[] {
  if (installed && accounts.length > 0 && accounts.every(account => account.ok)) return []
  const words = !installed ? 'gh, the tool for GitHub, is not installed.' : accounts.length === 0 ? 'OpenAgent pushes and opens pull requests with an account of its own, never your own login.' : 'GitHub no longer takes a login: add it again.'
  const label = !installed ? 'Install gh' : accounts.length === 0 ? 'Add a GitHub account' : 'Add your GitHub account again'
  return [{ kind: 'setup', scope: 'computer', id: ACCOUNT_STEP, words: 'Connect GitHub', detail: words, fix: { label, action: ADD_ACCOUNT } }]
}

/**
 * What stops a run the box would start in a project on GitHub, with no account named for it: OpenAgent
 * has no GitHub account to push and open its pull request as. Said as a step, its press the dialog
 * that adds one, where the run's check said it as a line to read (`problem`, left out where this is
 * said), and the card's step it says again (`step`). An account the session names is the check's to say, by its name.
 */
export function runAccountMissing(named: string | undefined, { accounts }: Pick<GithubAccounts, 'accounts'>): AttentionItem[] {
  if (named !== undefined || accounts.length > 0) return []
  return [
    {
      kind: 'setup',
      scope: 'run',
      id: 'run-account',
      words: 'Connect GitHub',
      detail: 'OpenAgent pushes and opens pull requests with a GitHub account of its own, never your own login.',
      fix: { label: 'Connect GitHub', action: ADD_ACCOUNT },
      problem: NO_ACCOUNT,
      step: ACCOUNT_STEP,
    },
  ]
}

/**
 * The project's open pull requests waiting on the person to merge them: a run's, by the requests its
 * record names (its own, and the ones it opened before), else by the branch a run worked on (the
 * newest run on it: a branch name reused by a later run, or a run continued on it, is that run's
 * now), else by a branch a working run's checkout left since it started, opened by its account (`left`, by run: a
 * session sent one task after another opens a request on each task's branch, and its record names them only once it
 * ends; one that checked out a contributor's request to review it moved through the contributor's), where a press of its row goes to the run; and one of no run that one of
 * OpenAgent's own accounts on this machine that are the person's (`agents`: on a machine shared by
 * a team, the ones they added, else every one) opened, which opens on GitHub. A request is the
 * person's to merge only where OpenAgent opened it: the project's other open requests, one they
 * opened by hand with their own login, someone else's, another person's agent's, are left out, and
 * out of the count. A draft of no run is not asking for review, so it is left out; a draft on a run's
 * branch is not: the agent opened it as a draft so it does not ask reviewers, and nothing else would
 * say the work is there. A request set to merge by itself once its checks pass waits on no one (#2614) while its checks
 * are going or green: it is left out, its run's with the rest. With a red check or a conflict, as `standing` says it, it
 * merges by itself no more, and waits on the person again, said so (#2800: auto-merge on, a red check, nothing moved it).
 */
export function requestsWaiting(open: readonly OpenPr[], runs: readonly RunSummary[], agents: readonly string[], left: ReadonlyMap<string, readonly string[]> = new Map(), standing: Standing = () => undefined): AttentionItem[] {
  return open.flatMap((pr): AttentionItem[] => {
    const stuck = pr.armed ? stuckWords(standing(pr.url)) : undefined
    if (pr.armed && stuck === undefined) return []
    const run = runOfRequest(pr, runs, left)
    if (!run && (pr.isDraft || pr.author === undefined || !agents.some(login => sameLogin(login, pr.author ?? '')))) return []
    return [
      {
        kind: 'waiting',
        ...(run ? { scope: 'run' as const, run: run.id } : { scope: 'project' as const }),
        id: pr.url,
        words: stuck ?? 'Needs merge',
        title: (run && runName(run, run.branch)) ?? pr.title,
        detail: `#${pr.number}`,
        mark: 'pull-request',
        ...(pr.createdAt ? { since: pr.createdAt } : {}),
        fix: { label: `Open PR #${pr.number}`, href: pr.url },
      },
    ]
  })
}

/** The checks and the conflict of the open request at `url`, as the last read of them said; none for one not read. */
export type Standing = (url: string) => { checks: readonly PullRequestCheck[]; conflictsWith?: string } | undefined

/** What stops a request set to merge by itself from merging, in a waiting item's words: a red check, else a conflict; none while its checks are going or green. */
function stuckWords(read: ReturnType<Standing>): string | undefined {
  if (read?.checks.some(check => check.state === 'failed')) return 'Checks failed'
  return read?.conflictsWith !== undefined ? 'Has conflicts' : undefined
}

/** The run an open request is of, as {@link requestsWaiting} says it; none for a request no run opened. */
function runOfRequest(pr: OpenPr, runs: readonly RunSummary[], left: ReadonlyMap<string, readonly string[]> = new Map()): RunSummary | undefined {
  const newest = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  const branch = pr.headRefName
  return (
    newest.find(one => one.pr?.url === pr.url || one.earlierPrs?.some(earlier => earlier.url === pr.url)) ??
    (branch !== undefined ? (newest.find(one => one.branch === branch) ?? newest.find(one => left.get(one.id)?.includes(branch) && openedSince(pr, one.startedAt) && openedByAccount(pr.author, one.options?.github?.account))) : undefined)
  )
}

/** Whether a request was opened at or after `since`; one whose opening time is unknown may have been. */
function openedSince(pr: OpenPr, since: string): boolean {
  return pr.createdAt === undefined || Date.parse(pr.createdAt) >= Date.parse(since)
}

/**
 * The branches each working run's checkout left since it started, by run, read only when an open
 * request its account opened since one started is of no run otherwise: the ones its record will name once it ends.
 */
async function leftByWorkingRuns(open: readonly OpenPr[], runs: readonly RunSummary[], branchesOf: (dir: string, since: string, runId: string) => Promise<string[]>): Promise<Map<string, readonly string[]>> {
  // The branches the project's own folder was on since are the person's: a run that works there notes the requests it opens.
  const working = runs.filter(run => run.status === 'working' && run.workspace !== undefined && !worksInFolder(run.options))
  if (!open.some(pr => pr.headRefName !== undefined && working.some(run => openedSince(pr, run.startedAt) && openedByAccount(pr.author, run.options?.github?.account)) && !runOfRequest(pr, runs))) return new Map()
  return new Map(await Promise.all(working.map(async run => [run.id, await branchesOf(run.workspace!, run.startedAt, run.id).catch(() => [])] as const)))
}

/**
 * The open pull requests of the project's runs' copies of other repositories, each waiting on the
 * person as its run's: a session that opened oa-newuser's #11 from a copy waits on its merge, and
 * its row in "Waiting on human" opens the session, not just the request. How each stands is what was
 * last read of it here (`read`): a copy of a project registered here is read with that project's
 * requests, another once its row in the session was shown. The same request listed by its own
 * project, with no run, is the same item: the lists keep the run's.
 */
export function copyRequestsWaiting(runs: readonly RunSummary[], read: readonly { url: string; state: string; title?: string }[]): AttentionItem[] {
  const states = new Map(read.map(pr => [pr.url, pr]))
  return runs.flatMap(run =>
    (run.copyPrs ?? []).flatMap((pr): AttentionItem[] => {
      const known = states.get(pr.url)
      if (known?.state !== 'open' && known?.state !== 'draft') return []
      return [
        {
          kind: 'waiting',
          scope: 'run',
          run: run.id,
          id: pr.url,
          words: 'Needs merge',
          title: runName(run, run.branch) ?? known.title ?? `${pr.repo} #${pr.number}`,
          detail: `${pr.repo} #${pr.number}`,
          mark: 'pull-request',
          ...(run.endedAt !== undefined ? { since: run.endedAt } : {}),
          fix: { label: `Open PR #${pr.number}`, href: pr.url },
        },
      ]
    }),
  )
}

/** The newest pull request of a branch on GitHub; none for a project that is not on GitHub. */
async function branchRequest(dir: string, branch: string): Promise<(PullRequest & { head?: string }) | undefined> {
  if ((await homeUrlFor(dir).catch(() => undefined)) === undefined) return undefined
  const [newest] = await listRequests(dir, { branch })
  return newest ? { number: newest.number, url: newest.url, ...(newest.head ? { head: newest.head } : {}) } : undefined
}

/** The requests of the project at `dir` opened since a time from any of these branches, oldest first; none for a project that is not on GitHub. */
async function requestsOpenedOn(dir: string, { branches, since, author }: { branches: readonly string[]; since: string; author?: string }): Promise<(PullRequest & { branch: string })[]> {
  if ((await homeUrlFor(dir).catch(() => undefined)) === undefined) return []
  const listed = await listRequests(dir, { since })
  return listed
    .filter(pr => branches.includes(pr.branch) && openedByAccount(pr.author, author))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(pr => ({ number: pr.number, url: pr.url, branch: pr.branch }))
}

/**
 * The pull request the agent opened, if any, read back off the branch the run's work is on; a
 * run with no branch has none. The run's request and the ones it opened before: a request other
 * than the run's puts that one among the earlier ones, each once, and never the run's own, so work
 * moved back to a branch takes its request back. The requests it opened on branches it left on the
 * way (`leftOn`: a session sent one task after another, each on a branch of its own, all in one
 * run) are earlier ones too, oldest first. The earlier ones are said whenever the run has had any,
 * so a list emptied by the work moving back is said too. Then the ones it opened from anywhere
 * else, which it noted as it opened them ({@link readNotedRequests}).
 */
async function readRequest(
  ctx: RunContext,
  requestOfBranch: NonNullable<GithubDeps['requestOfBranch']>,
  requestNumbered: NonNullable<GithubDeps['requestNumbered']>,
  leftOn: (dir: string, branch: string) => Promise<PullRequest[]>,
  openedInCopy: (dir: string) => Promise<CopyRequest[]>,
): Promise<void> {
  await readCopyRequests(ctx, requestOfBranch, openedInCopy)
  await readProjectRequest(ctx, requestOfBranch, requestNumbered, leftOn)
  await readNotedRequests(ctx)
}

/**
 * The project's request of the run's branch, and the ones it opened before: see {@link readRequest}. A branch with no
 * request of its own name, on a run whose record names none yet, has the request the run was called on when its work is
 * on it ({@link requestCalledOn}).
 */
async function readProjectRequest(ctx: RunContext, requestOfBranch: NonNullable<GithubDeps['requestOfBranch']>, requestNumbered: NonNullable<GithubDeps['requestNumbered']>, leftOn: (dir: string, branch: string) => Promise<PullRequest[]>): Promise<void> {
  const branch = ctx.facts['git-branches']?.branch
  if (branch === undefined || !ctx.project) return
  const before = ctx.facts.github ?? {}
  const [pr, left] = await Promise.all([requestOfBranch(ctx.project.dir, branch).catch(() => undefined), leftOn(ctx.project.dir, branch)])
  let named = before.pr
  let earlier = before.earlierPrs ?? []
  if (pr && named && pr.url !== named.url) earlier = [...earlier, { number: named.number, url: named.url }]
  if (pr) named = pr
  if (!named) named = await requestCalledOn(ctx, ctx.project.dir, branch, requestNumbered)
  earlier = [...earlier, ...left]
  earlier = earlier.filter((one, at) => one.url !== named?.url && earlier.findIndex(other => other.url === one.url) === at)
  ctx.facts.github = {
    ...(before.account !== undefined ? { account: before.account } : {}),
    ...(named ? { pr: named } : {}),
    ...(before.earlierPrs !== undefined || earlier.length > 0 ? { earlierPrs: earlier } : {}),
    ...(before.copyPrs !== undefined ? { copyPrs: before.copyPrs } : {}),
  }
}

/**
 * The pull request the run was called on, when the run's work is on it: a contributor's, from a fork that lets the
 * project's maintainers push to it, which the run pushed to by its address (`editableForkLine` in github-auto-reply).
 * Its branch has no request of its own name, and git keeps no ref of a push to an address, so its commits read as never
 * pushed, a week after the request merged (#2982). The request is the run's when its head holds the branch's last
 * commit, and that commit is not in the one the branch was made at: commits the run made on top and could not push still
 * wait on the person, and a branch with no commit past where it was made holds none of the run's work, though the request
 * may hold that commit.
 */
async function requestCalledOn(ctx: RunContext, dir: string, branch: string, requestNumbered: NonNullable<GithubDeps['requestNumbered']>, git: GitRunner = nodeGitRunner()): Promise<PullRequest | undefined> {
  const called = ctx.options.github?.calledOn
  if (called === undefined || !isRequestOf(called, await homeUrlFor(dir).catch(() => undefined))) return undefined
  const number = Number(/\/pull\/(\d+)/.exec(called)?.[1])
  const pr = Number.isSafeInteger(number) ? await requestNumbered(dir, number).catch(() => undefined) : undefined
  if (!pr?.head) return undefined
  const holds = (later: string) => git(['merge-base', '--is-ancestor', branch, later], dir).then(() => true, () => false)
  const start = ctx.facts['git-branches']?.baseCommit
  if (!(await holds(pr.head)) || (start !== undefined && (await holds(start)))) return undefined
  return { number: pr.number, url: pr.url }
}

/** The project's request `number`, with its head commit, as gh says it; none for an answer that names none. */
async function numberedRequest(dir: string, number: number): Promise<(PullRequest & { head?: string }) | undefined> {
  const view = JSON.parse(await nodeGhRunner()(['pr', 'view', String(number), '--json', 'number,url,headRefOid'], dir)) as { number?: unknown; url?: unknown; headRefOid?: unknown }
  if (typeof view.number !== 'number' || typeof view.url !== 'string') return undefined
  return { number: view.number, url: view.url, ...(typeof view.headRefOid === 'string' && view.headRefOid ? { head: view.headRefOid } : {}) }
}

/**
 * The requests the run's agent opened with `github open` that no folder of the run's has, noted
 * beside its log (`opened.ts`): from a clone it made outside its session (`/tmp/vike-react`), gone
 * by now as often as not (#2664). One of another repository's is kept with the copies' (`copyPrs`),
 * by its repository's name; one of the project's own, opened from a clone of it, with the ones the
 * run opened before (`earlierPrs`). One the run's record names already stays where it is.
 */
async function readNotedRequests(ctx: RunContext): Promise<void> {
  if (ctx.workspace === undefined) return
  // Beside its log, which a run that works in the project's folder keeps in its own.
  const noted = await readOpened(openedNoteIn(ctx.project && worksInFolder(ctx.options) ? worktreePath(ctx.project.dir, ctx.id) : ctx.workspace, ctx.id))
  if (noted.length === 0) return
  const before = ctx.facts.github ?? {}
  const named = new Set([before.pr?.url, ...(before.earlierPrs ?? []).map(pr => pr.url), ...(before.copyPrs ?? []).map(pr => pr.url)])
  const fresh = noted.filter(pr => !named.has(pr.url))
  if (fresh.length === 0) return
  const home = ctx.project ? await homeUrlFor(ctx.project.dir).catch(() => undefined) : undefined
  const own = fresh.filter(pr => isRequestOf(pr.url, home)).map(({ number, url }) => ({ number, url }))
  const others = fresh.filter(pr => !isRequestOf(pr.url, home))
  ctx.facts.github = {
    ...before,
    ...(own.length > 0 ? { earlierPrs: [...(before.earlierPrs ?? []), ...own] } : {}),
    ...(others.length > 0 ? { copyPrs: keptByCopy(before.copyPrs ?? [], others) } : {}),
  }
}

/** A request of one of the run's copies, as it is read back: the branch it is from where that is known. */
type CopyRequest = PullRequest & { branch?: string }

/**
 * The pull requests of the run's copies of other repositories, read back off each copy, whoever
 * opened them (the agent with `gh`, or a press), and kept on the run's record beside the project's,
 * so its row counts them: the one of the branch each copy is on now, and every one its agent opened
 * since it started from any other branch of the copy (`openedInCopy`): a session that made a second
 * checkout in its copy (`branches create`) and opened a request from it, or switched the copy to a
 * new branch, has both (vikejs/vike#3857 and #3858, #2577). The ones recorded before stay, by their
 * address: a request whose branch is gone is still the session's. Each copy's are together, oldest
 * first (`keptByCopy`). The copies are the ones its session's
 * folder holds: the ones made as it started, and the ones the agent brought in while it went on
 * (`add`, Auto), which the run's facts never name. A branch with no request of its own name may
 * carry one under another (`requestCarried`): a contributor's, checked out with `gh pr checkout`
 * and renamed, that the session's commits were made for, though it could not push them (#2807).
 */
async function readCopyRequests(ctx: RunContext, requestOfBranch: NonNullable<GithubDeps['requestOfBranch']>, openedInCopy: (dir: string) => Promise<CopyRequest[]>): Promise<void> {
  const git = nodeGitRunner()
  const home = sessionsHome()
  const made = ctx.facts['git-branches']?.copies?.made ?? []
  const copies = [...made, ...(await foundCopies(home, ctx.id, made, git).catch(() => []))]
  if (copies.length === 0) return
  const folder = ctx.facts['git-branches']?.copies?.folder ?? sessionFolder(home, ctx.id)
  const before = ctx.facts.github?.copyPrs ?? []
  const read = await Promise.all(
    copies.map(async ({ name }) => {
      const dir = join(folder, name)
      const branch = (await git(['branch', '--show-current'], dir).catch(() => '')).trim()
      const [pr, opened] = await Promise.all([branch ? requestOfBranch(dir, branch).catch(() => undefined) : undefined, openedInCopy(dir).catch(() => [])])
      const carried = !pr && branch ? await requestCarried(dir, branch, requestOfBranch, git).catch(() => undefined) : undefined
      const current = pr ? [{ number: pr.number, url: pr.url, branch }] : carried ? [carried] : []
      return [...opened, ...current].map(({ number, url, branch }) => ({ repo: name, number, url, ...(branch !== undefined ? { branch } : {}) }))
    }),
  )
  const copyPrs = keptByCopy(before, read.flat())
  if (copyPrs.length > 0) ctx.facts.github = { ...(ctx.facts.github ?? {}), copyPrs }
}

/**
 * The request a copy's branch carries under another name, by the name GitHub knows its head by: a
 * branch made with `gh pr checkout` pushes to the contributor's branch at their fork, and keeps
 * doing so when renamed. The request of that name is the branch's when its head is one of the
 * branch's own commits: in the branch, and not in the commit the copy was made at. None for a
 * branch that goes to origin, whose name there is its own, or to none.
 */
async function requestCarried(dir: string, branch: string, requestOfBranch: NonNullable<GithubDeps['requestOfBranch']>, git: GitRunner): Promise<CopyRequest | undefined> {
  const [remote, merge] = await Promise.all(['remote', 'merge'].map(key => git(['config', '--get', `branch.${branch}.${key}`], dir).then(out => out.trim(), () => '')))
  const upstream = merge?.replace(/^refs\/heads\//, '')
  if (!remote || remote === 'origin' || !upstream || upstream === branch) return undefined
  const pr = await requestOfBranch(dir, upstream)
  if (!pr?.head) return undefined
  const within = (tip: string) => git(['merge-base', '--is-ancestor', pr.head!, tip], dir).then(() => true, () => false)
  const start = await copyStart(dir, git)
  if (!(await within(branch)) || (start !== undefined && (await within(start)))) return undefined
  return { number: pr.number, url: pr.url, branch: upstream }
}
