import { homedir } from 'node:os'
import { nodeGitRunner } from '@openagt/git-branches'
import type { GitAccess, GitBranchesPlugin, RunAccount } from '@openagt/git-branches/plugin'
import { callerNow, sameLogin } from '@openagt/team'
import { remoteHostOf } from '@openagt/git'
import { defineModule, runName, worksInFolder, type ModuleDefinition, type PullRequestCheck, type PullRequestRead, type RunSummary } from '@openagt/hooks'
import type { AppContext, AttentionItem, UiPlugin } from '@openagt/ui/plugin'
import { COMPUTER, localStore, type Store } from '@openagt/local-data'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import { cachedChecks, cachedOpenPrs, cachedPrStates, checksRead, keepMerged, mergeLookup, onPrMerged, openedByAccount, readNamed, requestsRead, runRequestsOpen, type GitHostRequest, type OpenPr } from './pulls.js'

export type { OpenPr } from './pulls.js'
import { HOST, accountLogins, accountsRoot, readFacts, runEnv } from './accounts.js'
import { ownLoginsFor, teamLogin } from './team.js'
import { nodeGhRunner } from './gh.js'
import { isOnGithub, pushTargetAs, type GithubRunDeps } from './in-run.js'
import { ADD_ACCOUNT } from './ids.js'
import { cliAnswer, githubAccounts, hostAccounts } from './host-accounts.js'
import { keptPeople, type GitHubPerson } from './people.js'
import type { GithubAccounts } from './cli.js'
import { mergedSince as mergedSinceOn } from './requests.js'
import { branchesWorked } from './left-branches.js'
import { pushAsAccount } from './publish.js'
import { NO_ACCOUNT, accountNamed, tokenOf } from './working-account.js'

/**
 * github, the module (#2394): its accounts outside a run (`GitBranchesPlugin`): the one git work goes
 * as on GitHub (a push or a fetch a person's press makes), where a person's push goes (its fork, for
 * an account that cannot write to the project), whether a run could work as one before it starts,
 * and the people GitHub knows behind a project's commit emails. Its skill, with the command it
 * teaches, is in every run of a project on GitHub: its text says the project's pull requests are
 * there, which is wrong anywhere else. What a run does on GitHub is `in-run.ts`'s, which sessions calls.
 */

/** What the module works with; the real one when absent. */
export interface GithubDeps extends Pick<GithubRunDeps, 'onGithub' | 'pushTarget' | 'branchesWorked'> {
  /** How git outside a run reaches a repository on GitHub: as the account runs use; none when OpenAgent has none. */
  reach?: () => Promise<GitAccess | undefined>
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
  /** Who is told of each request a read here finds merged, with the folder it was read in ({@link onPrMerged}); the answer stops it. */
  merges?: (listener: (dir: string, request: GitHostRequest) => void) => () => void
  /** Tell the plugins on in the project at `dir` that its pull request `number` merged, so each closes what it closes. */
  tellMerged?: (dir: string, number: number) => Promise<unknown>
  /** The pull requests of the project at `dir` merged at or after `since`, an ISO time, each with when it merged; throws where GitHub cannot say. */
  mergedSince?: (dir: string, since: string) => Promise<{ number: number; mergedAt?: string }[]>
  now?: () => number
  /** Where what this computer's app keeps for the module is: the files on this computer without it. */
  store?: Store
}

/**
 * Where this computer's app keeps, in its own scope, until when it watched for merges: `{ "until": <ISO time> }`. The
 * pull requests merged after it, while the app was off, are told when it starts again.
 */
export const MERGES_WATCHED = 'github/merges-watched.json'

/** Until when this computer's app watched for merges, as it kept it; none before it first started. */
async function watchedUntil(store: Store): Promise<number | undefined> {
  const text = await store.read(COMPUTER, MERGES_WATCHED).catch(() => undefined)
  if (text === undefined) return undefined
  try {
    const until = Date.parse((JSON.parse(text) as { until?: unknown }).until as string)
    return Number.isNaN(until) ? undefined : until
  } catch {
    return undefined
  }
}

/** Keep that this computer's app watched for merges until `at`. */
async function keepWatched(store: Store, at: number): Promise<void> {
  await store.save(COMPUTER, { [MERGES_WATCHED]: `${JSON.stringify({ until: new Date(at).toISOString() })}\n` })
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
async function keepMergedIn(store: Store): Promise<() => void> {
  const kept = parseKept(await store.read(COMPUTER, MERGED_REQUESTS).catch(() => undefined))
  return keepMerged(Object.values(kept), merged =>
    store.save(COMPUTER, async files => ({
      [MERGED_REQUESTS]: `${JSON.stringify({ ...parseKept(await files.read(MERGED_REQUESTS)), ...Object.fromEntries(merged.map(request => [request.url, request])) })}\n`,
    })),
  )
}

/** The GitHub accounts behind a repository's commit emails, kept a day: `github people` in this process. */
const githubPeople = keptPeople(async (dir, emails) => {
  const said = await cliAnswer(['people', ...emails], dir)
  if (!said.ok) throw new Error(said.error)
  return said.output as GitHubPerson[]
})

export function githubModule(deps: GithubDeps = {}): ModuleDefinition & GitBranchesPlugin & SkillsPlugin & UiPlugin {
  const leftOf = deps.branchesWorked ?? branchesWorked
  const onGithub = deps.onGithub ?? isOnGithub
  const forkFor = deps.pushTarget ?? pushTargetAs
  const reach = deps.reach ?? runsAccountAccess
  const accounts = deps.accounts ?? githubAccounts
  const runAs = deps.runAs ?? accountEnv
  const people = deps.people ?? githubPeople
  const agentLogins = deps.agentLogins ?? (async () => ownLoginsFor(callerNow(), accountLogins(accountsRoot(process.env))))
  const merges = deps.merges ?? onPrMerged
  const tellMerged = deps.tellMerged ?? ((dir: string, number: number) => cliAnswer(['merged', String(number)], dir))
  const mergedSince = deps.mergedSince ?? ((dir: string, since: string) => mergedSinceOn(dir, since))
  const now = deps.now ?? Date.now
  const store = deps.store ?? localStore()
  let stopMerges: (() => void) | undefined
  let stopKeeping: (() => void) | undefined
  // The start under way, and whether it told every merge made while the app was off: only then is the time it stops kept.
  let watching: { caughtUp: boolean } | undefined
  /**
   * Tell the plugins of every pull request of the app's projects on GitHub merged after `from`, when the app last watched,
   * and before `to`, when it started watching again; then keep `to`. A project GitHub cannot answer for keeps the old time,
   * so the next start tells them again: a plugin told twice closes nothing more.
   */
  const catchUp = async (app: AppContext, to: number, kept: { caughtUp: boolean }): Promise<void> => {
    const from = await watchedUntil(store)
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
    await keepWatched(store, to)
    kept.caughtUp = true
  }
  return defineModule<GitBranchesPlugin & SkillsPlugin & UiPlugin>({
    name: 'github',
    ui: {
      // A pull request merged on GitHub, not by a press here (GitHub's auto-merge, which Merge PR arms, a person there): the plugins
      // are told the moment a read here sees it (`pullRequestMerged`), as Merge PR tells them, and close what it closes.
      // One merged while the app was off is told as it starts, from the time it kept as it stopped; one merged before that
      // is not, or every pull request the first listing finds merged would be told again.
      lifecycle: {
        started: async app => {
          const since = now()
          stopMerges?.()
          stopMerges = merges((dir, pullRequest) => {
            if (pullRequest.mergedAt !== undefined && Date.parse(pullRequest.mergedAt) >= since) void tellMerged(dir, pullRequest.number).catch(() => {})
          })
          watching = { caughtUp: false }
          void catchUp(app, since, watching).catch(() => {})
          stopKeeping?.()
          stopKeeping = await keepMergedIn(store)
        },
        stopping: async () => {
          stopMerges?.()
          stopMerges = undefined
          stopKeeping?.()
          stopKeeping = undefined
          const stopped = watching
          watching = undefined
          if (stopped?.caughtUp) await keepWatched(store, now()).catch(() => {})
        },
      },
      attention: async (args, app) => {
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
    },
    'git-branches': {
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
          if (!access) return { ok: false, error: 'OpenAgent has no account to push this branch as: add one in Settings › Accounts.' }
          return pushAsAccount(dir, branch, nodeGitRunner(access.env), cwd => forkFor(cwd, access.env))
        },
      },
    },
    skills: {
      // A session with no project too: it works on GitHub in its copies of repos (its pull requests, their comments) as a project's session does in its checkout.
      runSkills: async ({ project }) => (!project || (await onGithub(project.dir)) ? [{ name: 'github', dir: new URL('../', import.meta.url), command: 'github' }] : []),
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
