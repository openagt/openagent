import { accountLogins, accountsRoot } from './accounts.js'
import { branchesWorked } from './left-branches.js'
import { cachedChecks, cachedOpenPrs, cachedPrStates, checksRead, onPrMerged, openedByAccount, readNamed, requestsRead, sessionRequestsOpen, type GitHostRequest, type OpenPr } from './pulls.js'
import { cliAnswer, githubAccounts } from './host-accounts.js'
import { isOnGithub, type GithubSessionDeps } from './session-steps.js'
import { mergedSince as mergedSinceOn } from './requests.js'
import { NO_ACCOUNT } from './working-account.js'
import { ownLoginsFor } from './team.js'
import type { GithubAccounts } from './cli.js'
import type { PullRequestCheck } from '@openagt/sessions'
import { callerNow, sameLogin } from '@openagt/team'
import { sessionsOf, sessionName, type SessionOptions, type SessionSummary } from '@openagt/sessions'
import { worksInFolder } from '@openagt/sessions/folder'
import type { AppContext, AttentionItem, UiPlugin } from '@openagt/ui/plugin'
import { COMPUTER, localStore, type Store } from '@openagt/local-data'
import { ADD_ACCOUNT } from './ids.js'
import { teammates } from './teammates.js'

/**
 * What github does in the dashboard (`UiPlugin`): the pull requests that wait on the person and what sessions need on GitHub, as it lists
 * them, and the plugins told of each pull request merged while this computer's app runs, or while it was off.
 */

/** What it works with; the real one when absent. */
export interface DashboardDeps extends Pick<GithubSessionDeps, 'onGithub' | 'branchesWorked'> {
  /** OpenAgent's GitHub accounts and gh's own state, as the Accounts page lists them. */
  accounts?: () => Promise<Pick<GithubAccounts, 'installed' | 'accounts'>>
  /** The open pull requests of the project at `dir`; throws where GitHub cannot say. */
  openRequests?: (dir: string) => Promise<OpenPr[]>
  /** The open requests the sessions' records name that the listing (`openRequests`) does not have yet (`sessionRequestsOpen`). */
  sessionRequests?: (dir: string, sessions: readonly SessionSummary[], listed: readonly OpenPr[]) => Promise<OpenPr[]>
  /** The logins of OpenAgent's own GitHub accounts on this computer that are the person's: a request of no session waits on them only when one of these opened it. */
  agentLogins?: () => Promise<string[]>
  /** Read how every recent request of the project at `dir` stands. */
  requestStates?: (dir: string) => Promise<unknown>
  /** Read the requests at `urls`, which the sessions of the project at `where.cwd` name, that its listing does not have ({@link readNamed}). */
  namedRequests?: (urls: readonly string[], where: { cwd: string }) => Promise<void>
  /** The checks and the conflict of the open request at `url`, as the last read of them said ({@link checksRead}). */
  standing?: Standing
  /** Read the checks of every open request of the project at `dir`. */
  requestChecks?: (dir: string) => Promise<unknown>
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

export function inDashboard(deps: DashboardDeps = {}): UiPlugin['ui'] {
  const leftOf = deps.branchesWorked ?? branchesWorked
  const onGithub = deps.onGithub ?? isOnGithub
  const accounts = deps.accounts ?? githubAccounts
  const agentLogins = deps.agentLogins ?? (async () => ownLoginsFor(callerNow(), accountLogins(accountsRoot(process.env))))
  const merges = deps.merges ?? onPrMerged
  const tellMerged = deps.tellMerged ?? ((dir: string, number: number) => cliAnswer(['merged', String(number)], dir))
  const mergedSince = deps.mergedSince ?? ((dir: string, since: string) => mergedSinceOn(dir, since))
  const now = deps.now ?? Date.now
  const store = deps.store ?? localStore()
  let stopMerges: (() => void) | undefined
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
  return {
    teammates,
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
      },
      stopping: async () => {
        stopMerges?.()
        stopMerges = undefined
        const stopped = watching
        watching = undefined
        if (stopped?.caughtUp) await keepWatched(store, now()).catch(() => {})
      },
    },
    attention: async (args, app) => {
      // No project: the sessions that have none. A request one opened from its copy of a project waits as that session's, as a project's session's does.
      if (args.project === undefined) {
        const [missing, sessions] = await Promise.all([accounts(), sessionsOf(app.plugins).list().catch(() => [])])
        return [...accountsMissing(missing), ...copyRequestsWaiting(sessions, requestsRead())]
      }
      if (!(await onGithub(args.project.dir))) return []
      // Asked about the session a box would start: with no account of OpenAgent's, what stops it, with its press, and nothing else,
      // A session that works in the project's folder publishes nothing, and needs none. Nothing else is said then,
      // since the project's requests are read as one of its accounts: those reads would refuse, and take the step down with them.
      const options: SessionOptions | undefined = args.options
      const toStart = options === undefined || worksInFolder(options) ? [] : await accounts().then(read => sessionAccountMissing(options.github?.account, read), (): AttentionItem[] => [])
      if (toStart.length > 0) return toStart
      // Every request of the project read with them, whatever its state: the lists mark a session whose request merged.
      // Sessions that cannot be listed tell no request apart: each is still said, as the project's.
      const [open, sessions, agents] = await Promise.all([
        (deps.openRequests ?? cachedOpenPrs)(args.project.dir),
        sessionsOf(app.plugins).list(args.project).catch(() => []),
        agentLogins().catch((): string[] => []),
        (deps.requestStates ?? cachedPrStates)(args.project.dir).catch(() => undefined),
        // Every open request's checks and conflicts, in one read, on every page: the marks beside their numbers fill as they end.
        // A read that lands after this answer (a push moved a branch) tells the lists itself.
        (deps.requestChecks ?? cachedChecks)(args.project.dir),
      ])
      // The sessions' requests older than the project's listing are read by their numbers, behind this answer: the lists are told once they are.
      void (deps.namedRequests ?? readNamed)(sessions.flatMap(session => [...(session.pr ? [session.pr] : []), ...(session.earlierPrs ?? [])].map(pr => pr.url)), { cwd: args.project.dir })
      // A request a session just opened, which the listing does not have yet, is said as its page says it.
      const opened = await (deps.sessionRequests ?? sessionRequestsOpen)(args.project.dir, sessions, open).catch((): OpenPr[] => [])
      const all = [...open, ...opened]
      return [...requestsWaiting(all, sessions, agents, await leftByWorkingSessions(all, sessions, leftOf), deps.standing ?? checksRead), ...copyRequestsWaiting(sessions, requestsRead())]
    },
  }
}

/** The id of the onboarding card's step that connects GitHub: the item about the session to start that says it again names it. */
const ACCOUNT_STEP = 'no-account'

/**
 * What sessions need on GitHub, as the onboarding card says it: gh, an account of OpenAgent's own, or a login GitHub still takes. Its fix is the dialog
 * that adds an account, which installs gh first where it is missing.
 */
export function accountsMissing({ installed, accounts }: Pick<GithubAccounts, 'installed' | 'accounts'>): AttentionItem[] {
  if (installed && accounts.length > 0 && accounts.every(account => account.ok)) return []
  const words = !installed ? "gh, GitHub's command-line tool, is not installed." : accounts.length === 0 ? 'OpenAgent pushes and opens pull requests with an account of its own, never your own login.' : 'GitHub no longer accepts a login: add the account again.'
  const label = !installed ? 'Install gh' : accounts.length === 0 ? 'Add a GitHub account' : 'Add the GitHub account again'
  return [{ kind: 'setup', scope: 'computer', id: ACCOUNT_STEP, words: 'Connect GitHub', detail: words, fix: { label, action: ADD_ACCOUNT } }]
}

/**
 * What stops a session the box would start in a project on GitHub, with no account named for it: OpenAgent
 * has no GitHub account to push and open its pull request as. Said as a step, its press the dialog
 * that adds one, where the session's check said it as a line to read (`problem`, left out where this is
 * said), and the card's step it says again (`step`). An account the session names is the check's to say, by its name.
 */
export function sessionAccountMissing(named: string | undefined, { accounts }: Pick<GithubAccounts, 'accounts'>): AttentionItem[] {
  if (named !== undefined || accounts.length > 0) return []
  return [
    {
      kind: 'setup',
      scope: 'session',
      id: 'session-account',
      words: 'Connect GitHub',
      detail: 'OpenAgent pushes and opens pull requests with a GitHub account of its own, never your own login.',
      fix: { label: 'Connect GitHub', action: ADD_ACCOUNT },
      problem: NO_ACCOUNT,
      step: ACCOUNT_STEP,
    },
  ]
}

/**
 * The project's open pull requests waiting on the person to merge them: a session's, by the requests its
 * record names (its own, and the ones it opened before), else by the branch a session worked on (the
 * newest session on it: a branch name reused by a later session, or a session continued on it, is that session's
 * now), else by a branch a working session's copy left since it started, opened by its account (`left`, by session: a
 * session sent one task after another opens a request on each task's branch, and its record names them only once it
 * ends; one that checked out a contributor's request to review it moved through the contributor's), where a press of its row goes to the session; and one of no session that one of
 * OpenAgent's own accounts on this computer that are the person's (`agents`: on a computer shared by
 * a team, the ones they added, else every one) opened, which opens on GitHub. A request is the
 * person's to merge only where OpenAgent opened it: the project's other open requests, one they
 * opened by hand with their own login, someone else's, another person's agent's, are left out, and
 * out of the count. A draft of no session is not asking for review, so it is left out; a draft on a session's
 * branch is not: the agent opened it as a draft so it does not ask reviewers, and nothing else would
 * say the work is there. A request set to merge by itself once its checks pass waits on no one (#2614) while its checks
 * are going or green: it is left out, its session's with the rest. With a red check or a conflict, as `standing` says it, it
 * merges by itself no more, and waits on the person again, said so (#2800: auto-merge on, a red check, nothing moved it).
 */
export function requestsWaiting(open: readonly OpenPr[], sessions: readonly SessionSummary[], agents: readonly string[], left: ReadonlyMap<string, readonly string[]> = new Map(), standing: Standing = () => undefined): AttentionItem[] {
  return open.flatMap((pr): AttentionItem[] => {
    const stuck = pr.armed ? stuckWords(standing(pr.url)) : undefined
    if (pr.armed && stuck === undefined) return []
    const session = sessionOfRequest(pr, sessions, left)
    if (!session && (pr.isDraft || pr.author === undefined || !agents.some(login => sameLogin(login, pr.author ?? '')))) return []
    return [
      {
        kind: 'waiting',
        ...(session ? { scope: 'session' as const, session: session.id } : { scope: 'project' as const }),
        id: pr.url,
        words: stuck ?? 'Needs merge',
        title: (session && sessionName(session, session.branch)) ?? pr.title,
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

/** The session an open request is of, as {@link requestsWaiting} says it; none for a request no session opened. */
function sessionOfRequest(pr: OpenPr, sessions: readonly SessionSummary[], left: ReadonlyMap<string, readonly string[]> = new Map()): SessionSummary | undefined {
  const newest = [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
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
 * The branches each working session's copy left since it started, by session, read only when an open
 * request its account opened since one started is of no session otherwise: the ones its record will name once it ends.
 */
async function leftByWorkingSessions(open: readonly OpenPr[], sessions: readonly SessionSummary[], branchesOf: (dir: string, since: string, sessionId: string) => Promise<string[]>): Promise<Map<string, readonly string[]>> {
  // The branches the project's own folder was on since are the person's: a session that works there notes the requests it opens.
  const working = sessions.filter(session => session.status === 'working' && session.workspace !== undefined && !worksInFolder(session.options))
  if (!open.some(pr => pr.headRefName !== undefined && working.some(session => openedSince(pr, session.startedAt) && openedByAccount(pr.author, session.options?.github?.account)) && !sessionOfRequest(pr, sessions))) return new Map()
  return new Map(await Promise.all(working.map(async session => [session.id, await branchesOf(session.workspace!, session.startedAt, session.id).catch(() => [])] as const)))
}

/**
 * The open pull requests of the project's sessions' copies of other repositories, each waiting on the
 * person as its session's: a session that opened oa-newuser's #11 from a copy waits on its merge, and
 * its row in "Waiting on human" opens the session, not just the request. How each stands is what was
 * last read of it here (`read`): a copy of a project registered here is read with that project's
 * requests, another once its row in the session was shown. The same request listed by its own
 * project, with no session, is the same item: the lists keep the session's.
 */
export function copyRequestsWaiting(sessions: readonly SessionSummary[], read: readonly { url: string; state: string; title?: string }[]): AttentionItem[] {
  const states = new Map(read.map(pr => [pr.url, pr]))
  return sessions.flatMap(session =>
    (session.copyPrs ?? []).flatMap((pr): AttentionItem[] => {
      const known = states.get(pr.url)
      if (known?.state !== 'open' && known?.state !== 'draft') return []
      return [
        {
          kind: 'waiting',
          scope: 'session',
          session: session.id,
          id: pr.url,
          words: 'Needs merge',
          title: sessionName(session, session.branch) ?? known.title ?? `${pr.repo} #${pr.number}`,
          detail: `${pr.repo} #${pr.number}`,
          mark: 'pull-request',
          ...(session.endedAt !== undefined ? { since: session.endedAt } : {}),
          fix: { label: `Open PR #${pr.number}`, href: pr.url },
        },
      ]
    }),
  )
}
