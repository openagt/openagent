import { cachedRead, invalidate, type Cached } from './cache.js'
import { homeUrlFor } from './home.js'
import { cliAnswer } from './host-accounts.js'
import { sameLogin } from '@openagt/team'
import type { PullRequestCheck, PullRequestRead, SessionWithRequests } from '@openagt/sessions'
import { isRequestOf } from './opened.js'
import { checksGoing, type RequestChecks } from './checks.js'
import { nodeGitRunner } from '@openagt/git'
import { COMPUTER, localStore, type Store } from '@openagt/local-data'
import type { MergeLookup } from '@openagt/git/plugin'
import { REQUESTS_LIMIT, type Request, type RequestsQuery } from './requests.js'

/**
 * The pull requests the dashboard reads (#1820), in one place, each asked of GitHub with this
 * package's own `requests`, as the account sessions use: a branch's request, a branch's whole request
 * history, and the project's open requests. Reads only: opening and landing are github's (`handoff.ts`). A
 * repository that is not on GitHub has no pull requests here, and every read answers "none" for it.
 *
 * The shapes are the dashboard's own ({@link LinkedPr}, {@link OpenPr}), copied out of what
 * `requests` answers rather than passed through, so a field it adds cannot leak into what callers
 * keep.
 *
 * Every read here keeps what it answered of each request as the newest word on it ({@link readRequests}),
 * and every cached read answers each request as that newest word says: a branch's read and the
 * project's listing are cached apart, each on its own clock, and a request merged said "merged"
 * in the session's header and "open" in its sidebar row until the listing's turn came.
 */

/** A pull request as `requests` prints it. */
export type GitHostRequest = Request

/** What a read of requests answered: the requests, or why there are none. */
export type RequestsOutcome = { ok: true; requests: Request[] } | { ok: false; error: string }

/** Where a repository's requests are read; none for a repository that is not on GitHub. */
export interface GitHostSource {
  requests(query: RequestsQuery): Promise<RequestsOutcome>
}

/** A query, as the flags `github requests` takes it in. */
function queryFlags(query: RequestsQuery): string[] {
  return [
    ...(query.branch !== undefined ? [`--branch=${query.branch}`] : []),
    ...(query.state !== undefined ? ['--state', query.state] : []),
    ...(query.since !== undefined ? ['--since', query.since] : []),
    ...(query.numbers !== undefined ? [`--numbers=${query.numbers.join(',')}`] : []),
  ]
}

/** The requests of the repository at `cwd`, or none for one that is not on GitHub. */
export type GitHostFor = (cwd: string) => Promise<GitHostSource | undefined>

/** The repository at `cwd`'s requests on GitHub, read with `github requests` in this process; none for a repository that is not on GitHub. */
export const projectGitHost: GitHostFor = async cwd => {
  if ((await homeUrlFor(cwd).catch(() => undefined)) === undefined) return undefined
  return {
    requests: async query => {
      const said = await cliAnswer(['requests', ...queryFlags(query)], cwd)
      return said.ok ? { ok: true, requests: Array.isArray(said.output) ? (said.output as Request[]) : [] } : said
    },
  }
}

/**
 * The requests of the GitHub repository `owner/name` (`slug`), wherever it is asked from, as the
 * account sessions use: a repository with no folder here, the one a session's agent cloned outside its
 * session and opened a request from (#2664).
 */
export function repositoryGitHost(slug: string, cwd?: string): GitHostSource {
  return {
    requests: async query => {
      const said = await cliAnswer(['requests', `--repo=${slug}`, ...queryFlags(query)], cwd)
      return said.ok ? { ok: true, requests: Array.isArray(said.output) ? (said.output as Request[]) : [] } : said
    },
  }
}

/** Every request read here, by its address, as the read asked last said it, and that read's turn. */
const newest = new Map<string, { request: GitHostRequest; turn: number }>()

/** The turn of the last read asked: an answer from a read asked earlier never overwrites a later one's, however late it comes. */
let turns = 0

/** Who is told each time what the lists of sessions mark a request by is otherwise than before. */
const moveListeners = new Set<() => void>()

/**
 * Call `listener` each time the lists of sessions have something new to mark a request by, until the
 * answer is called: it was read for the first time, or stands otherwise than it was last read (opened,
 * merged, closed, out of draft, its lines, its last commit, its checks), or is found to be a session's.
 * Once for each read, however many it found moved.
 */
export function onPrMoved(listener: () => void): () => void {
  const own = (): void => listener()
  moveListeners.add(own)
  return () => void moveListeners.delete(own)
}

/** Tell whoever listens ({@link onPrMoved}). */
export function tellPrMoved(): void {
  for (const listener of [...moveListeners]) listener()
}

/** Whether the lists mark `now` otherwise than `before`, the same request as it was last read. */
function movedFrom(before: GitHostRequest | undefined, now: GitHostRequest): boolean {
  return before === undefined || listedStateOf(before) !== listedStateOf(now) || before.head !== now.head || before.additions !== now.additions || before.deletions !== now.deletions
}

/** Who is told of each request a read here finds merged that no read before it found merged, with the folder of the project it was read in. */
const mergeListeners = new Set<(cwd: string, request: GitHostRequest) => void>()

/**
 * Call `listener` with each request a read of a project's finds merged that no read before it
 * found merged, however it merged (GitHub's auto-merge, a person on GitHub, a press here), and the
 * folder it was read in, until the answer is called: once per request. A request read for the first
 * time merged is told too, however long ago it merged.
 */
export function onPrMerged(listener: (cwd: string, request: GitHostRequest) => void): () => void {
  const own = (cwd: string, request: GitHostRequest): void => listener(cwd, request)
  mergeListeners.add(own)
  return () => void mergeListeners.delete(own)
}

/**
 * Ask a project's git host for requests, and keep each one it answered as the newest word on it.
 * `cwd`, the folder of the project they are of, where there is one: the requests found merged are
 * told ({@link onPrMerged}).
 */
async function readRequests(source: GitHostSource, query: Parameters<GitHostSource['requests']>[0], cwd?: string): Promise<RequestsOutcome> {
  const turn = ++turns
  const listed = await source.requests(query)
  if (!listed.ok) return listed
  let moved = false
  const merged: GitHostRequest[] = []
  for (const request of listed.requests) {
    const before = newest.get(request.url)
    if (before && before.turn > turn) continue
    if (movedFrom(before?.request, request)) moved = true
    if (request.state === 'merged' && before?.request.state !== 'merged') merged.push(request)
    newest.set(request.url, { request, turn })
  }
  if (moved) tellPrMoved()
  if (cwd !== undefined) for (const request of merged) for (const listener of [...mergeListeners]) listener(cwd, request)
  return listed
}

/**
 * How every request read here stands, as the newest read of each says, with its checks and its
 * conflict while it is open: what the lists of sessions mark each session's requests by.
 * Checks of a commit that is no longer its head are none, never the old ones: a push started new ones.
 */
export function requestsRead(): PullRequestRead[] {
  return [...newest.values()].map(({ request }) => {
    const read = request.state === 'open' ? checksRead(request.url) : undefined
    return {
      url: request.url,
      number: request.number,
      state: listedStateOf(request),
      ...(request.title ? { title: request.title } : {}),
      ...(request.branch ? { branch: request.branch } : {}),
      ...(request.additions !== undefined && request.deletions !== undefined ? { additions: request.additions, deletions: request.deletions } : {}),
      ...(read !== undefined ? { checks: read.checks, ...(read.conflictsWith !== undefined ? { conflictsWith: read.conflictsWith } : {}) } : {}),
    }
  })
}

/** An open request's checks as a read of its repository said them: of which head commit, from which branch, and its conflict; which repository's read (`key`), and its turn. */
interface ChecksKept {
  key: string
  head?: string
  branch?: string
  checks: PullRequestCheck[]
  conflictsWith?: string
  turn: number
}

/** Every open request's checks read here, by its address, as the newest read of its repository's said them. */
const checksAt = new Map<string, ChecksKept>()

/** A head commit a push this computer saw put on a branch, by the repository's key and the branch, and when: its request's checks are the old commit's until a read says that head. */
const awaited = new Map<string, Map<string, { head: string; at: number }>>()

/** How long a head a push put on a branch is waited for: GitHub says it within seconds; one it never says (a branch of the same name elsewhere) is let go. */
export const AWAIT_HEAD_MS = 5 * 60_000

/** The head a push put on `branch` of the repository `key`, while it is still waited for. */
function awaitedHead(key: string, branch: string | undefined, now: number = Date.now()): string | undefined {
  const pushed = branch !== undefined ? awaited.get(key)?.get(branch) : undefined
  return pushed !== undefined && now - pushed.at < AWAIT_HEAD_MS ? pushed.head : undefined
}

/** Whether the checks kept of a request are of a commit that is not its head any more: a push this computer saw, or a newer read of the request, says another. */
function staleChecks(url: string, kept: ChecksKept): boolean {
  const pushed = awaitedHead(kept.key, kept.branch)
  if (pushed !== undefined && pushed !== kept.head) return true
  const listed = newest.get(url)
  return listed !== undefined && listed.turn > kept.turn && listed.request.head !== '' && kept.head !== undefined && listed.request.head !== kept.head
}

/** The checks and the conflict of the request at `url`, as the newest read said them: none for one not read; no checks and no conflict while they are of a commit that is no longer its head. */
export function checksRead(url: string): { checks: PullRequestCheck[]; conflictsWith?: string } | undefined {
  const kept = checksAt.get(url)
  if (kept === undefined) return undefined
  if (staleChecks(url, kept)) return { checks: [] }
  return { checks: kept.checks, ...(kept.conflictsWith !== undefined ? { conflictsWith: kept.conflictsWith } : {}) }
}

/**
 * How old a repository's checks may be before they are read again while one of them is going: the
 * dashboard asks every 15 s (the waiting list, a session's page), and each of its asks reads them
 * again then.
 */
export const CHECKS_GOING_MS = 10_000

/**
 * How old they may be once every one has ended: a push made elsewhere starts new ones, which come to
 * a page within about 30 s (read every other ask). One gh call per repository.
 */
export const CHECKS_ENDED_MS = 20_000

/** Whether the last read of each repository's checks found one going, or a head it waits for, by its key. */
const checksGoingAt = new Map<string, boolean>()

/** The branches of each repository's origin as this computer's remote-tracking refs said them at its last ask, by its key. */
const originRefsAt = new Map<string, Map<string, string>>()

/** Where a repository's open requests' checks are read: the one at `cwd`, or `repo` (`owner/name`) from there. */
export type ChecksSource = (cwd: string, repo: string | undefined) => Promise<RequestChecks[]>

/** The checks read with `github checks` in this process, as the account sessions use. */
export const cliChecks: ChecksSource = async (cwd, repo) => {
  const said = await cliAnswer(['checks', ...(repo !== undefined ? [`--repo=${repo}`] : [])], cwd)
  if (!said.ok) throw new Error(said.error)
  return Array.isArray(said.output) ? (said.output as RequestChecks[]) : []
}

/** The branches of origin as the remote-tracking refs of the repository at `cwd` say them, by name: what a push to origin from any of its checkouts moves. */
export type OriginRefs = (cwd: string) => Promise<Map<string, string>>

/** Read with one `git for-each-ref`: no network. */
export const originRefs: OriginRefs = async cwd => {
  const out = await nodeGitRunner()(['for-each-ref', '--format=%(refname:lstrip=3)%09%(objectname)', 'refs/remotes/origin'], cwd)
  return new Map(out.split('\n').flatMap(line => {
    const [branch, head] = line.split('\t')
    return branch && head && branch !== 'HEAD' ? [[branch, head] as [string, string]] : []
  }))
}

/** The key a repository's checks are kept and read under: its name on GitHub, whichever of its folders asks. */
async function checksKey(cwd: string, repo: string | undefined): Promise<string | undefined> {
  const slug = repo ?? (await homeUrlFor(cwd).catch(() => undefined))?.slice('https://github.com/'.length)
  return slug === undefined ? undefined : ['checks', slug.toLowerCase()].join(KEY_SEP)
}

/**
 * A push this computer made put `head` on `branch` of the repository at `cwd`: the request of the
 * branch has no checks until a read says that head, and its checks are read again at the next ask.
 * What a press that pushes says (Open PR, a push into the request); a push to origin from a session
 * moves origin's remote-tracking ref, which every ask reads itself.
 */
export async function pushedHead(cwd: string, branch: string, head: string, now: number = Date.now()): Promise<void> {
  const key = await checksKey(cwd, undefined)
  if (key === undefined) return
  awaited.set(key, new Map([...(awaited.get(key) ?? []), [branch, { head, at: now }]]))
  invalidate(key)
  tellPrMoved()
}

/** What a read of checks is given beside where: its source, and how origin's refs are read. */
export interface ChecksOptions {
  read?: ChecksSource
  refs?: OriginRefs
  now?: () => number
}

/**
 * Read the checks of the open requests of the repository at `cwd`, or of the GitHub repository
 * `repo` (`owner/name`), with their conflicts, in one read of GitHub. Again at each ask while a push
 * this computer saw waits for GitHub to say its head (origin's remote-tracking ref moved since the
 * last ask, or {@link pushedHead}), once the last read is {@link CHECKS_GOING_MS} old while a check
 * was going, and {@link CHECKS_ENDED_MS} once all had ended. Each is kept as the newest word on its
 * request ({@link requestsRead}); a read that changed one, in the background too, tells whoever listens for a
 * request moving ({@link onPrMoved}) then, not at the next ask, and so does a push that leaves one with none. A repository not on GitHub, or a read gh cannot answer, leaves them as they were.
 */
export async function cachedChecks(cwd: string, repo?: string, options: ChecksOptions = {}): Promise<void> {
  const { read = cliChecks, refs = originRefs, now = Date.now } = options
  const key = await checksKey(cwd, repo)
  if (key === undefined) return
  // A branch of origin this computer moved since the last ask: a push from one of its checkouts.
  let pushedNow = false
  if (repo === undefined) {
    const heads = await refs(cwd).catch(() => undefined)
    const before = originRefsAt.get(key)
    if (heads !== undefined) {
      originRefsAt.set(key, heads)
      if (before !== undefined) for (const [branch, head] of heads) if (before.get(branch) !== head) {
        awaited.set(key, new Map([...(awaited.get(key) ?? []), [branch, { head, at: now() }]]))
        pushedNow = true
      }
    }
  }
  const waiting = [...checksAt].some(([url, kept]) => kept.key === key && staleChecks(url, kept))
  if (pushedNow && waiting) tellPrMoved()
  const ttlMs = waiting ? 0 : checksGoingAt.get(key) === false ? CHECKS_ENDED_MS : CHECKS_GOING_MS
  await cachedRead(
    key,
    async () => {
      const turn = ++turns
      const listed = await read(cwd, repo)
      let moved = false
      let headMoved = false
      for (const { url, head, branch, checks, conflictsWith } of listed) {
        const before = checksAt.get(url)
        if (before !== undefined && before.head !== head) headMoved = true
        const kept: ChecksKept = { key, ...(head !== undefined ? { head } : {}), ...(branch !== undefined ? { branch } : {}), checks, ...(conflictsWith !== undefined ? { conflictsWith } : {}), turn }
        if (before === undefined || before.head !== kept.head || JSON.stringify(before.checks) !== JSON.stringify(checks) || before.conflictsWith !== conflictsWith) moved = true
        checksAt.set(url, kept)
        // GitHub says the head a push put there: it is waited for no more.
        const pushed = branch !== undefined ? awaited.get(key)?.get(branch) : undefined
        if (pushed !== undefined && pushed.head === head) awaited.get(key)!.delete(branch!)
      }
      // A head GitHub does not say yet, or a new one, whose checks may not have started yet, is read again soon: they start in seconds.
      checksGoingAt.set(key, headMoved || listed.some(request => checksGoing(request.checks) || awaitedHead(key, request.branch, now()) !== undefined))
      if (moved) tellPrMoved()
      return true
    },
    { ttlMs, now },
  ).catch(() => undefined)
}

/**
 * Whether a request opened on a branch a session's checkout left is the session's: one its account (`account`, a login)
 * opened. A session that checks out a contributor's request to review it moves through that request's branch, and
 * the request is the contributor's. Any is, for a session whose account is not known.
 */
export function openedByAccount(author: string | undefined, account: string | undefined): boolean {
  return account === undefined || (author !== undefined && sameLogin(author, account))
}

/**
 * The requests of the repository at `cwd` read here that were opened from any of `branches` at or
 * after `since`, by `account` when one is given ({@link openedByAccount}), oldest first: what a working session opened on
 * the branches its checkout left, which its record names only once it ends. None for a repository that is not on GitHub.
 */
export async function requestsReadOn(cwd: string, branches: readonly string[], since: string, account?: string): Promise<{ number: number; url: string; branch: string }[]> {
  if (branches.length === 0) return []
  const home = await homeUrlFor(cwd).catch(() => undefined)
  if (home === undefined) return []
  const prefix = `${home.toLowerCase()}/pull/`
  const from = Date.parse(since)
  return [...newest.values()]
    .map(({ request }) => request)
    .filter(request => request.url.toLowerCase().startsWith(prefix) && branches.includes(request.branch) && Date.parse(request.createdAt) >= from && openedByAccount(request.author, account))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(request => ({ number: request.number, url: request.url, branch: request.branch }))
}

/** The request at `url` as the newest read here said it; none for one not read. */
export function requestAt(url: string): GitHostRequest | undefined {
  return newest.get(url)?.request
}

/** A request as the newest read says it: the newest word on the same address, else as it was read. */
function newestOf(pr: LinkedPr): LinkedPr {
  const known = newest.get(pr.url)
  return known ? linkedPrOf(known.request) : pr
}

/** The PR opened for a branch, when there is one. */
export interface LinkedPr {
  number: number
  url: string
  /** OPEN / MERGED / CLOSED, as the git host reports it; UNKNOWN for a recorded request no live read confirmed. */
  state: string
  title: string
  /** ISO creation time, when the read included it: what tells one agent's PR from a predecessor's. */
  createdAt?: string
  /**
   * The head commit the PR covers, when the read included it (#1512): what tells "the branch's
   * PR already landed everything" from "the session kept working after its PR merged".
   */
  headRefOid?: string
  /** The branch it goes into, when the read included it. */
  base?: string
  /** The commit a merged PR landed as on the base branch, when the git host said. */
  mergeCommit?: string
  /** The git host will merge it by itself once its checks pass. */
  armed?: true
}

/** An open PR, as what waits on the person lists it (#632). */
export interface OpenPr {
  number: number
  title: string
  url: string
  /**
   * Draft PRs are generally left off the queue: a draft is not asking for review.
   *
   * The exception is a draft OpenAgent opened for itself (#1102), which {@link headRefName}
   * is what tells apart.
   */
  isDraft: boolean
  /** The branch the PR is from, so a session's own PR can be recognised as ours (#1102). */
  headRefName?: string
  createdAt?: string
  /** Who opened it, by GitHub login: a request of no session waits on the person only when it is one of theirs. */
  author?: string
  /** The git host will merge it by itself once its checks pass: it waits on no one (#2614). */
  armed?: true
}

/**
 * A best-effort PR lookup, for a named branch or for the checkout's current branch. One type for
 * both: the named-branch form is the general one, and "the current branch" is just omitting it.
 */
export type PrLookup = (cwd: string, branch?: string) => Promise<LinkedPr | undefined>

/**
 * The branch-addressed form, for a caller that always names one (#799): a finished session's
 * worktree may be gone, so "the current branch" would silently be the project's, not the
 * session's. Narrower than {@link PrLookup} on purpose, so that invariant is in the type.
 */
export type BranchPrLookup = (cwd: string, branch: string) => Promise<LinkedPr | undefined>

/** Lists a checkout's open PRs; rejects when the git host could not answer. */
export type PrLister = (cwd: string) => Promise<OpenPr[]>

/** A provider's request as OpenAgent keeps it: the state upper-cased, the head as the request's commit. */
export function linkedPrOf(request: GitHostRequest): LinkedPr {
  return {
    number: request.number,
    url: request.url,
    state: request.state.toUpperCase(),
    title: request.title,
    ...(request.createdAt ? { createdAt: request.createdAt } : {}),
    ...(request.head ? { headRefOid: request.head } : {}),
    ...(request.base ? { base: request.base } : {}),
    ...(request.mergeCommit ? { mergeCommit: request.mergeCommit } : {}),
    ...(request.armed ? { armed: true as const } : {}),
  }
}

/** A provider's open request as the waiting list keeps it. */
export function openPrOf(request: GitHostRequest): OpenPr {
  return {
    number: request.number,
    title: request.title,
    url: request.url,
    isDraft: request.draft,
    ...(request.branch ? { headRefName: request.branch } : {}),
    ...(request.createdAt ? { createdAt: request.createdAt } : {}),
    ...(request.author ? { author: request.author } : {}),
    ...(request.armed ? { armed: true as const } : {}),
  }
}

/**
 * Every PR a branch name has ever had, newest first (#1251).
 *
 * The newest request for a head *in any state* is what a single view would answer, so a session
 * whose prompt pins its branch name (`openagent/triage-quick`) inherits a predecessor's
 * merged PR as its own. The list form keeps the whole history so {@link pickSessionPr} can decide
 * which entry, if any, belongs to the agent asking. Resolves `[]` when the project has no git host or
 * the git host could not answer — indistinguishable from "no PRs", which is what every caller would do
 * with a failure anyway.
 */
export async function prsForBranch(cwd: string, branch: string, gitHost: GitHostFor = projectGitHost): Promise<LinkedPr[]> {
  return prsForBranchOrThrow(cwd, branch, gitHost).catch((): LinkedPr[] => [])
}

/**
 * {@link prsForBranch} for a caller about to *open* a PR (#1601): a listing the git host could not
 * answer throws instead of reading as "no PRs", because "none" and "could not tell" must not look
 * alike there — the difference is a second draft PR on a branch that already has one. A project
 * with no git host has none, truthfully.
 */
export async function prsForBranchOrThrow(cwd: string, branch: string, gitHost: GitHostFor = projectGitHost): Promise<LinkedPr[]> {
  const source = await gitHost(cwd)
  if (!source) return []
  const listed = await readRequests(source, { branch, state: 'all' }, cwd)
  if (!listed.ok) throw new Error(listed.error)
  return listed.requests.map(linkedPrOf)
}

/** The newest PR of `branch`, in any state, or undefined when it has none or the git host cannot tell. */
export async function prView(cwd: string, branch: string, gitHost: GitHostFor = projectGitHost): Promise<LinkedPr | undefined> {
  return (await prsForBranch(cwd, branch, gitHost))[0]
}

/**
 * The cached form of {@link prView} (#1028), and what the dashboard's panels use.
 *
 * A PR lookup costs a process where the git reads beside it cost ten milliseconds, and the answer
 * changes about as often as someone opens a PR. Cached per checkout and branch, shared between
 * the worktree bar and the handoff summary, and refreshed behind whoever asks. `pending` says the
 * answer is not known yet rather than that there is no PR — the difference matters to a caller
 * deciding whether to offer "Open PR". A read with no branch to ask about answers nothing at once.
 * The request is as the newest read of it says, whichever read that was.
 */
export async function cachedPrView(cwd: string, branch?: string, gitHost: GitHostFor = projectGitHost): Promise<Cached<LinkedPr | undefined>> {
  if (branch === undefined) return { value: undefined, pending: false }
  const read = await cachedRead(prCacheKey(cwd, branch), () => prView(cwd, branch, gitHost))
  return read.value ? { ...read, value: newestOf(read.value) } : read
}

/** Forget a branch's PR, after an action that changes whether it has one, and with it how the project's PRs stand and which are open. */
export function forgetPr(cwd: string, branch?: string): void {
  invalidate(prCacheKey(cwd, branch))
  invalidate(prStatesCacheKey(cwd))
  invalidate(openPrsCacheKey(cwd))
}

/** How a session's pull request stands, as its row in the list of sessions shows it. */
export type PrState = 'open' | 'draft' | 'merged' | 'closed'

/** A pull request as the project's listing has it: how it stands, and its title. */
export interface ListedPr {
  state: PrState
  title: string
}

/** How a request stands, as its row marks it: an open draft is a draft. */
function listedStateOf(request: GitHostRequest): PrState {
  return request.state === 'open' && request.draft ? 'draft' : request.state
}

/** How the project's requests stand, by address: what {@link cachedPrStates} answers. */
export interface PrStates {
  get(url: string): ListedPr | undefined
}

/**
 * How each of a project's newest pull requests stands, and its title, by its address: what the list
 * of sessions marks each session's PR with. One listing of the project's requests, whatever their state,
 * rather than one per session; a request older than what the git host lists is read by {@link readNamed}. A
 * listing the git host cannot answer throws.
 */
export async function prStates(cwd: string, gitHost: GitHostFor = projectGitHost): Promise<Map<string, ListedPr>> {
  const source = await gitHost(cwd)
  if (!source) return new Map()
  const listed = await readRequests(source, { state: 'all' }, cwd)
  if (!listed.ok) throw new Error(listed.error)
  return new Map(listed.requests.map(request => [request.url, { state: listedStateOf(request), title: request.title }]))
}

/**
 * The cached form of {@link prStates} (#1028): the list of sessions is polled every few seconds, and a
 * PR's state changes far less often. Each request stands as the newest read of it says, the
 * listing's or a branch's, so a row says "merged" with its session's header and not a minute after.
 * A listing that fails is kept like an answer, so a git host that cannot answer is asked again a
 * minute later, not at every poll; and while a read is on its way, after a request was opened or
 * merged here, the rows keep the states they had.
 */
export async function cachedPrStates(cwd: string, gitHost: GitHostFor = projectGitHost): Promise<PrStates> {
  await listedOf(cwd, gitHost)
  return {
    get: url => {
      const known = newest.get(url)?.request
      return known && { state: listedStateOf(known), title: known.title }
    },
  }
}

/** The addresses a project's listing has, read as {@link cachedPrStates} says; none where the git host could not answer. */
function listedOf(cwd: string, gitHost: GitHostFor, options: { wait?: true } = {}): Promise<Cached<ReadonlySet<string> | undefined>> {
  return cachedRead(
    prStatesCacheKey(cwd),
    () =>
      prStates(cwd, gitHost).then(
        states => new Set(states.keys()),
        () => undefined,
      ),
    options,
  )
}

/**
 * How the requests of the GitHub repository `owner/name` (`slug`) stand, read as {@link cachedPrStates}
 * reads a project's, once a minute at most: a repository with no folder here, whose requests a session
 * opened from a clone it made outside its session (#2664). Each read is kept as the newest word on
 * its requests ({@link requestsRead}).
 */
export async function cachedRepositoryStates(slug: string, source: GitHostSource = repositoryGitHost(slug)): Promise<void> {
  await listedOfRepository(slug, source)
}

/** The addresses a repository's listing has, read as {@link cachedRepositoryStates} says; none where GitHub could not answer. */
function listedOfRepository(slug: string, source: GitHostSource, options: { wait?: true } = {}): Promise<Cached<ReadonlySet<string> | undefined>> {
  return cachedRead(
    `pr-states:repository:${slug.toLowerCase()}`,
    () =>
      readRequests(source, { state: 'all' }).then(
        listed => (listed.ok ? new Set(listed.requests.map(request => request.url)) : undefined),
        () => undefined,
      ),
    options,
  )
}

/** How soon a request a session names, which its repository's listing does not have, is read again by its number, until it is merged. */
export const NAMED_AGAIN_MS = 60_000

/** When each request a session names was last read by its number, by its address. */
const namedAsked = new Map<string, number>()

/**
 * Where this computer keeps, in its own scope, the requests sessions name that it read merged by their number, by
 * address: they stay merged, so they are not asked again after a restart.
 */
export const MERGED_REQUESTS = 'github/merged-requests.json'

/** The requests kept merged, by address, off the file's text; none where it cannot be read. */
function parseKept(text: string | undefined): Record<string, GitHostRequest> {
  try {
    const kept = JSON.parse(text ?? '{}') as unknown
    return typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? (kept as Record<string, GitHostRequest>) : {}
  } catch {
    return {}
  }
}

/** This computer's files, where the merged requests are kept. */
let computerStore: Store | undefined

/** The stores whose merged requests this process took in, each once. */
const takenIn = new WeakMap<Store, Promise<void>>()

/** Take in the requests an earlier process kept merged in `store`: each stands so, until a read here says more. */
function takeInMerged(store: Store): Promise<void> {
  let taking = takenIn.get(store)
  if (taking === undefined) {
    taking = store.read(COMPUTER, MERGED_REQUESTS).then(
      text => {
        const fresh = Object.values(parseKept(text)).filter(request => !newest.has(request.url))
        for (const request of fresh) newest.set(request.url, { request, turn: 0 })
        if (fresh.length > 0) tellPrMoved()
      },
      () => undefined,
    )
    takenIn.set(store, taking)
  }
  return taking
}

/** Keep `merged` in `store`, beside the ones kept there. */
async function keepMerged(store: Store, merged: readonly GitHostRequest[]): Promise<void> {
  await store.save(COMPUTER, async files => ({
    [MERGED_REQUESTS]: `${JSON.stringify({ ...parseKept(await files.read(MERGED_REQUESTS)), ...Object.fromEntries(merged.map(request => [request.url, request])) })}\n`,
  }))
}

/**
 * Read the requests at `urls`, which sessions name, that the listing of their repository does not
 * have: it has only the newest {@link REQUESTS_LIMIT}, and a session's request is often older. Those of
 * the repository at `cwd`, or of the GitHub repository `slug` (`owner/name`); the rest are left out. All in
 * one read, by their numbers, each again after {@link NAMED_AGAIN_MS} until it is merged: from then on it is
 * kept so in `store`, this computer's files. Never throws: one GitHub cannot answer is asked again later.
 */
export async function readNamed(urls: readonly string[], where: { cwd: string; slug?: string; gitHost?: GitHostFor; store?: Store }, now: () => number = Date.now): Promise<void> {
  const { cwd, slug, gitHost = projectGitHost, store = (computerStore ??= localStore()) } = where
  await takeInMerged(store)
  const home = slug !== undefined ? `https://github.com/${slug}` : await homeUrlFor(cwd).catch(() => undefined)
  if (home === undefined) return
  const unmerged = [...new Set(urls)].filter(url => isRequestOf(url, home) && newest.get(url)?.request.state !== 'merged')
  if (unmerged.length === 0) return
  const source = slug !== undefined ? repositoryGitHost(slug, cwd) : await gitHost(cwd).catch(() => undefined)
  if (source === undefined) return
  const listed = (await (slug !== undefined ? listedOfRepository(slug, source, { wait: true }) : listedOf(cwd, gitHost, { wait: true }))).value
  if (listed === undefined) return
  const at = now()
  const due = unmerged.filter(url => !listed.has(url) && newest.get(url)?.request.state !== 'merged' && at - (namedAsked.get(url) ?? -Infinity) >= NAMED_AGAIN_MS)
  if (due.length === 0) return
  for (const url of due) namedAsked.set(url, at)
  const read = await readRequests(source, { numbers: due.map(url => Number(url.slice(url.lastIndexOf('/') + 1))) }, slug === undefined ? cwd : undefined).catch(() => undefined)
  if (!read?.ok) return
  const merged = read.requests.filter(request => request.state === 'merged')
  if (merged.length > 0) await keepMerged(store, merged).catch(() => {})
}

/**
 * The cached form of {@link prsForBranch}, shared through the same read-through cache (#1028), each
 * request as the newest read of it says. A read GitHub did not answer is no answer: it is never
 * kept as "no requests", and the ask that waited for it is answered nothing.
 */
export async function cachedPrsForBranch(cwd: string, branch: string, gitHost: GitHostFor = projectGitHost, options: { wait?: true } = {}): Promise<Cached<LinkedPr[]>> {
  const read = await cachedRead(branchPrsCacheKey(cwd, branch), () => prsForBranchOrThrow(cwd, branch, gitHost), options)
  return read.value ? { ...read, value: withHeld(cwd, branch, read.value.map(newestOf)) } : read
}

/** How long a request this computer just acted on is known as it left it, over GitHub's lists: they lag a few seconds behind an open or a close. */
export const HELD_MS = 30_000

/** The requests this computer just opened, closed or merged, by checkout and branch, until when each is held. */
const held = new Map<string, { pr: LinkedPr; until: number }>()

/**
 * A request this computer just opened, closed or merged: the branch's requests say it so for
 * {@link HELD_MS}, whatever GitHub lists meanwhile, which may not have the new one yet, or may
 * still say open the one just closed.
 */
export function holdRequest(cwd: string, branch: string, pr: LinkedPr, now: number = Date.now()): void {
  held.set(branchPrsCacheKey(cwd, branch), { pr, until: now + HELD_MS })
}

/** The branch's requests with the one this computer holds, in its place, or first. */
function withHeld(cwd: string, branch: string, listed: LinkedPr[], now: number = Date.now()): LinkedPr[] {
  const key = branchPrsCacheKey(cwd, branch)
  const hold = held.get(key)
  if (!hold) return listed
  if (now >= hold.until) {
    held.delete(key)
    return listed
  }
  return [hold.pr, ...listed.filter(pr => pr.url !== hold.pr.url)]
}

/**
 * The commit request `number` of `branch` merged as, and the branch's last commit it merged, as the
 * cache last read the branch's requests: still being asked while a first read is out.
 */
export async function mergeLookup(cwd: string, branch: string, number: number, gitHost: GitHostFor = projectGitHost): Promise<MergeLookup> {
  const read = await cachedPrsForBranch(cwd, branch, gitHost).catch((): Cached<LinkedPr[]> => ({ value: undefined, pending: false }))
  if (read.pending && read.value === undefined) return { pending: true }
  const pr = read.value?.find(one => one.number === number)
  return pr?.mergeCommit ? { pending: false, commit: pr.mergeCommit, ...(pr.headRefOid ? { head: pr.headRefOid } : {}) } : { pending: false }
}

/** Forget a branch's PR history, after an action that changes it (opening one). */
export function forgetBranchPrs(cwd: string, branch: string): void {
  invalidate(branchPrsCacheKey(cwd, branch))
}

/** An unprintable separator, so paths cannot collide with the keys. */
const KEY_SEP = String.fromCharCode(0)

function prCacheKey(cwd: string, branch?: string): string {
  return ['pr', cwd, branch ?? ''].join(KEY_SEP)
}

function prStatesCacheKey(cwd: string): string {
  return ['pr-states', cwd].join(KEY_SEP)
}

function openPrsCacheKey(cwd: string): string {
  return ['open-prs', cwd].join(KEY_SEP)
}

function branchPrsCacheKey(cwd: string, branch: string): string {
  return ['prs', cwd, branch].join(KEY_SEP)
}

/**
 * The PR that belongs to an agent, out of every PR its branch name has had (#1251/#1255).
 *
 * An OPEN PR always counts: a git host allows one open PR per head branch, so whatever is open on the
 * session's branch is where its pushed commits land. A closed one counts only when it was created
 * after the agent started (`since`, the agent's `startedAt`) — the oldest such entry, which is the one
 * this agent's handoff opened. Anything older is a previous agent's PR wearing the same branch name,
 * which is exactly what showed a merged two-day-old PR as a fresh session's own. Without `since`
 * only an open PR is trusted.
 *
 * `order` exists for the one caller asking a different question (#1512). `'first'` answers
 * identity — which PR did *this agent* open, so a later agent's must not be the answer. `'latest'`
 * answers the handoff decision — which PR last saw the branch, so "did the session keep working
 * past it" is readable off that PR's `headRefOid`; there the oldest entry would call work that a
 * second PR already landed unlanded.
 */
export function pickSessionPr(prs: LinkedPr[], since?: string, order: 'first' | 'latest' = 'first'): LinkedPr | undefined {
  const open = prs.find(pr => pr.state === 'OPEN')
  if (open) return open
  if (!since) return undefined
  const closed = prs
    .filter(pr => pr.createdAt && pr.createdAt >= since)
    .sort((a, b) => ((a.createdAt ?? '') < (b.createdAt ?? '') ? -1 : 1))
  return order === 'latest' ? closed.at(-1) : closed[0]
}

/**
 * A project's open PRs, through its git host. Unlike the other reads here it *rejects* when the git host
 * could not answer — no remote, not signed in, the git host unreachable — instead of resolving `[]`.
 *
 * "No PRs are open" and "I could not look" are different answers, and its caller keeps a baseline
 * of what it has already announced (#1623): taking the second for the first makes the next
 * successful read announce every already-open PR as new. The caller decides what a failure costs;
 * it cannot decide what it never hears about. A project with no git host package has none open.
 */
export async function openPrs(cwd: string, gitHost: GitHostFor = projectGitHost): Promise<OpenPr[]> {
  const source = await gitHost(cwd)
  if (!source) return []
  const listed = await readRequests(source, { state: 'open' }, cwd)
  if (!listed.ok) throw new Error(listed.error)
  await readLeftOpen(cwd, source, listed.requests)
  return listed.requests.map(openPrOf)
}

/**
 * The requests of the repository at `cwd` read here as open that a whole listing of its open ones
 * (`open`) no longer has: merged or closed since. Each one's branch is read again before the
 * listing answers, so how the request stands (its mark, its bar's Merge PR) moves with the list of
 * what waits on the person, not when the project's own listing next comes round a minute later.
 * A listing cut at {@link REQUESTS_LIMIT} is not whole: a request missing from it may be open still.
 */
async function readLeftOpen(cwd: string, source: GitHostSource, open: readonly Request[]): Promise<void> {
  if (open.length >= REQUESTS_LIMIT) return
  const home = await homeUrlFor(cwd).catch(() => undefined)
  if (home === undefined) return
  const prefix = `${home.toLowerCase()}/pull/`
  const still = new Set(open.map(request => request.url))
  const branches = new Set(
    [...newest.values()].flatMap(({ request }) => (request.state === 'open' && request.branch && !still.has(request.url) && request.url.toLowerCase().startsWith(prefix) ? [request.branch] : [])),
  )
  await Promise.all([...branches].map(branch => readRequests(source, { branch, state: 'all' }, cwd).catch(() => undefined)))
}

/** How old a project's list of open requests may be before it is read again, behind whoever asks. */
const OPEN_PRS_TTL_MS = 20_000

/** How long a first ask of a project's open requests waits for them: the git host answers well within it. */
const OPEN_PRS_FIRST_MS = 15_000

/**
 * The cached form of {@link openPrs} (#1028), for "Waiting on human": it asked the git host at every
 * poll of every page that shows it, and the page waited. The first ask waits for the answer; after
 * that the list last read answers at once and is read again behind it once it is
 * {@link OPEN_PRS_TTL_MS} old. A request opened or merged here is read again at once
 * ({@link forgetPr}). A first read that fails rejects, as {@link openPrs} does; a later one keeps
 * the list last read. A request a newer read found merged, closed or out of draft is as that read says.
 */
export async function cachedOpenPrs(cwd: string, read: (cwd: string) => Promise<OpenPr[]> = openPrs): Promise<OpenPr[]> {
  const cached = await cachedRead(openPrsCacheKey(cwd), () => read(cwd), { ttlMs: OPEN_PRS_TTL_MS, budgetMs: OPEN_PRS_FIRST_MS })
  if (cached.value === undefined) throw new Error('the open pull requests could not be read')
  return cached.value.flatMap(pr => {
    const known = newest.get(pr.url)?.request
    if (!known) return [pr]
    return known.state === 'open' ? [{ ...pr, isDraft: known.draft }] : []
  })
}

/** How long after its session ended a request its record names, which no read here has yet, is read by its branch. */
const SESSION_REQUEST_RECENT_MS = 10 * 60_000

/** How soon a session's request its branch's read did not have yet is asked again: GitHub lists a new one a few seconds after it is opened. */
const SESSION_REQUEST_AGAIN_MS = 5_000

/** When each session's request no read had yet was last asked by its branch, by its address. */
const sessionRequestAsked = new Map<string, number>()

/**
 * The open requests the project's sessions' records name that its listing of open ones (`listed`) does
 * not have yet, as the newest read of each says: a request a session opened is on its record, and
 * its page reads it by its branch, at once, while the listing is read again only once it is 20 s
 * old, and GitHub lists a new request a few seconds late. So "Waiting on human" says it the moment
 * the session's page does. A request no read has yet, of a session working or ended in the last
 * {@link SESSION_REQUEST_RECENT_MS}, is read by its branch now.
 */
export async function sessionRequestsOpen(cwd: string, sessions: readonly SessionWithRequests[], listed: readonly OpenPr[], gitHost: GitHostFor = projectGitHost, now: number = Date.now()): Promise<OpenPr[]> {
  const have = new Set(listed.map(pr => pr.url))
  const recent = (session: SessionWithRequests) => session.status === 'working' || (session.endedAt !== undefined && now - Date.parse(session.endedAt) < SESSION_REQUEST_RECENT_MS)
  const found = await Promise.all(
    sessions.map(async (session): Promise<OpenPr[]> => {
      const url = session.pr?.url
      if (url === undefined || have.has(url)) return []
      const asked = sessionRequestAsked.get(url)
      if (!newest.has(url) && session.branch !== undefined && recent(session) && (asked === undefined || now - asked >= SESSION_REQUEST_AGAIN_MS)) {
        sessionRequestAsked.set(url, now)
        forgetBranchPrs(cwd, session.branch)
        await cachedPrsForBranch(cwd, session.branch, gitHost, { wait: true }).catch(() => undefined)
      }
      const known = newest.get(url)?.request
      return known?.state === 'open' ? [openPrOf(known)] : []
    }),
  )
  return [...new Map(found.flat().map(pr => [pr.url, pr])).values()]
}
