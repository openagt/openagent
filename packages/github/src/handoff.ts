import { nodeGitRunner, readBranchStates, readHandoff, workAt, type Handoff, type HandoffCommit, type WorkAt } from '@openagt/git-branches'
import type { GitRunner, RunFound } from '@openagt/hooks'
import { homeUrlFor } from './home.js'
import { cachedPrStates, cachedPrsForBranch, forgetBranchPrs, forgetPr, linkedPrOf, pickAgentPr, prsForBranchOrThrow, projectGitHost, readNamed, requestAt, type GitHostFor, type LinkedPr } from './pulls.js'

// The pull request of an ended run's work (#799), in the bar above its message box: which of its
// branch's requests is the run's, and what the bar offers for it. The branch's own facts are
// git-branches' (`readHandoff`); the requests are GitHub's, read here. What this decides is about
// the run: when an existing request is the answer and when a new one is, and what a new one says.
//
// Once a request exists it is not offered again: the bar names it, and what waits on the person
// lists it. What is offered is what it still needs: the push of commits it does not have, and its
// merge. Work committed after it merged or closed is offered the next one.

/** What the bar offers for a run's pull request now; nothing of it when nothing is to be done with one. */
export interface PrHandoff {
  /** The run's request, when it has one this read could tell. */
  pr?: LinkedPr
  /** A request can be opened for the branch: it has work no request has, on GitHub, all of it committed. */
  open?: {
    /** The branch is on origin as it is here: opening it pushes nothing. */
    pushed: boolean
    branch: string
    /** What a request into the default branch would carry beyond the run's own work: a run started from another branch rides on that branch's work. */
    carries?: Carries
  }
  /** The request is open, and the branch has commits it does not: they are pushed first. */
  update?: true
  /** The request is open and can be merged. */
  merge?: true
  /** The account a merge pressed here goes as, where the bar knows one of OpenAgent's accounts here may merge. */
  mergeAs?: string
  /** No account of OpenAgent's here may merge into the repository: the request is merged on GitHub. Why, in a few words beside the press and whole in its hover. */
  mergeOnGithub?: { note: string; why: string }
  /** The request merges by itself once its checks pass. */
  armed?: true
  /** The request is open and conflicts with this branch, the one it goes into: GitHub cannot merge it until it is fixed. */
  conflictsWith?: string
  /**
   * The open request has a conflict or failed checks, and nothing hands them to the agent yet: not
   * `/reply`, nor a press here that asked it already. The bar's first press asks it to fix them.
   */
  fix?: { conflictsWith?: string; failed: number }
}

/** What a pull request against the default branch would carry, beyond the run's own work. */
export interface Carries {
  base: string
  commits: number
  files: number
  insertions: number
  deletions: number
}

/** What is read for a run's request: where its work is, what its branch holds, its request, and whether the branch kept going past a merged or closed one. */
export interface PrRead {
  at: WorkAt
  handoff: Handoff
  pr?: LinkedPr
  movedPast: boolean
  onGithub: boolean
  /** GitHub did not answer for the branch's requests: whether it has one is not known. */
  unread?: true
}

/** What the reads go through; the real ones when absent. */
export interface PrDeps {
  gitHost?: GitHostFor
  git?: GitRunner
  /** What a branch holds, as git-branches reads it. */
  branch?: (at: WorkAt) => Promise<Handoff | undefined>
  /** Whether the repository at `cwd` is on GitHub. */
  onGithub?: (cwd: string) => Promise<boolean>
  /** Read the branch's requests from GitHub now, and throw where it cannot tell: a press about to open one must not take "could not tell" for "none". */
  fresh?: true
}

/** Whether the run's record says it works: its card says `running` while its process does. */
export function isWorking(status: string | undefined): boolean {
  return status === 'running' || status === 'working'
}

/**
 * The run's request and what its branch holds, in the project at `root` or in its copy `repo`.
 * The run's own request first: the one its record names (read live for its state, among its
 * branch's requests, else among the project's: {@link requestElsewhere}), else the first
 * of its branch's requests a run that started when it did opened ({@link pickAgentPr}); whether
 * the branch kept going is asked of the latest, the one that last saw it. A branch with none of
 * its own name may carry a request under the name it pushes to ({@link requestCarrying}). None for
 * a run with neither a branch nor a landed commit.
 */
export async function readRunPr(root: string, agentId: string, run: RunFound | undefined, repo: string | undefined, deps: PrDeps = {}): Promise<PrRead | undefined> {
  const at = await workAt(root, agentId, run, repo)
  if (!at) return undefined
  const handoff = await (deps.branch ?? readHandoff)(at).catch(() => undefined)
  if (!handoff) return undefined
  const onGithub = await (deps.onGithub ?? (async cwd => (await homeUrlFor(cwd).catch(() => undefined)) !== undefined))(at.cwd)
  const record = run?.record
  const branch = at.branch
  const asked = onGithub && branch !== undefined ? await requestsOf(at.cwd, branch, record?.endedAt, deps) : []
  const listed = asked ?? []
  // A copy's request is on no record: the one its branch has is the copy's.
  const recorded = repo === undefined ? record?.pr : undefined
  const live = recorded ? (listed.find(pr => pr.number === recorded.number) ?? (onGithub ? await requestElsewhere(at.cwd, recorded.url, deps.gitHost ?? projectGitHost) : undefined)) : undefined
  const carried = !recorded && asked?.length === 0 && branch !== undefined ? await requestCarrying(at.cwd, branch, handoff.commits, record?.endedAt, deps) : undefined
  const pr = recorded ? (live ?? { ...recorded, state: 'UNKNOWN', title: '' }) : (pickAgentPr(listed, record?.startedAt) ?? carried)
  const latest = pickAgentPr(listed, record?.startedAt, 'latest') ?? pr
  const movedPast = await commitsPast(at.cwd, latest, handoff.commits, deps.git)
  return { at, handoff, ...(pr ? { pr } : {}), movedPast, onGithub, ...(asked === undefined ? { unread: true as const } : {}) }
}

/** Read the request at `url` when nothing here has: with the project's listing, else, older than what that has, by its number. */
async function readUnread(cwd: string, url: string, gitHost: GitHostFor): Promise<void> {
  if (requestAt(url) === undefined) await cachedPrStates(cwd, gitHost).catch(() => undefined)
  if (requestAt(url) === undefined) await readNamed([url], { cwd, gitHost })
}

/**
 * A request the run's record names that is not one of its branch's, as the project's latest read of its requests says
 * it: the one the run was called on, a contributor's from their fork, which it pushed to (#2982). None for one not read.
 */
async function requestElsewhere(cwd: string, url: string, gitHost: GitHostFor): Promise<LinkedPr | undefined> {
  await readUnread(cwd, url, gitHost)
  const known = requestAt(url)
  return known ? linkedPrOf(known) : undefined
}

/** One of a run's earlier requests, as {@link readEarlierPr} reads it: the request, where it is (the project, or the copy it is of), and the branch it is from where it is known. */
export interface EarlierPrRead {
  pr: LinkedPr
  cwd: string
  branch?: string
}

/**
 * One of the requests of the project the run opened before its last (its record's `earlierPrs`), by
 * its number, or one of a copy's other than the one of the branch the copy is on (`copy`: its
 * name, and where it is, among the record's `copyPrs`: a copy may have several, #2577), as GitHub
 * says it now: read with its branch's requests, so a request this machine just merged or closed is
 * said so while GitHub's lists lag (`holdRequest`). None for a number that is not one of them; its
 * state unknown where GitHub has not listed it.
 */
export async function readEarlierPr(root: string, run: RunFound | undefined, number: number, gitHost: GitHostFor = projectGitHost, copy?: { repo: string; cwd: string }): Promise<EarlierPrRead | undefined> {
  const named = copy !== undefined ? run?.record?.copyPrs?.find(pr => pr.repo === copy.repo && pr.number === number) : run?.record?.earlierPrs?.find(pr => pr.number === number && pr.url !== run.record?.pr?.url)
  if (!named) return undefined
  const cwd = copy?.cwd ?? root
  // Its read names its branch: what the request is read again by.
  await readUnread(cwd, named.url, gitHost)
  const recorded = (named as { branch?: string }).branch
  const branch = recorded || requestAt(named.url)?.branch || undefined
  const listed = branch !== undefined ? (await cachedPrsForBranch(cwd, branch, gitHost, { wait: true }).catch(() => undefined))?.value : undefined
  const pr = listed?.find(one => one.url === named.url) ?? { number: named.number, url: named.url, state: 'UNKNOWN', title: '' }
  return { pr, cwd, ...(branch !== undefined ? { branch } : {}) }
}

/** What the bar offers for one of a run's earlier requests: its merge while it is open, nothing to push or open, since the branch's work is its last request's. */
export function earlierPrHandoff(read: EarlierPrRead | undefined): PrHandoff {
  if (!read) return {}
  const { pr } = read
  if (pr.state !== 'OPEN') return { pr }
  return pr.armed ? { pr, armed: true } : { pr, merge: true }
}

/**
 * The request a branch carries on under another name: a pull request checked out with `gh pr
 * checkout` is a branch of a name of its own (`pr-3832`) that pushes to the contributor's branch
 * (`codex/literal-hash-fragment-links`) at their fork, by its address, and GitHub knows the
 * request by that one. Whoever opened it, and whenever: it is the branch's when its head is one of
 * the branch's commits. None for a branch that goes to origin, whose name is its name on GitHub.
 */
async function requestCarrying(cwd: string, branch: string, commits: HandoffCommit[], endedAt: string | undefined, deps: PrDeps): Promise<LinkedPr | undefined> {
  const git = deps.git ?? nodeGitRunner()
  const [remote, merge] = await Promise.all(['remote', 'merge'].map(key => git(['config', '--get', `branch.${branch}.${key}`], cwd).then(out => out.trim(), () => '')))
  const upstream = merge?.replace(/^refs\/heads\//, '')
  if (!remote || remote === 'origin' || !upstream || upstream === branch) return undefined
  const ours = new Set(commits.map(commit => commit.sha))
  return (await requestsOf(cwd, upstream, endedAt, deps))?.find(pr => pr.headRefOid !== undefined && ours.has(pr.headRefOid))
}

/**
 * The branch's requests, through the cache (`cache.ts`): an answer still out is waited for, since
 * acting on "not known yet" is how a second request gets opened, and one read before the run ended
 * is read again, since it cannot know of a request the run opened on its way out. None when GitHub
 * did not answer: "could not tell" is never "no requests".
 */
async function requestsOf(cwd: string, branch: string, endedAt: string | undefined, deps: PrDeps): Promise<LinkedPr[] | undefined> {
  const gitHost = deps.gitHost ?? projectGitHost
  if (deps.fresh) return prsForBranchOrThrow(cwd, branch, gitHost)
  // Waited for through the cache, so what it reads is kept for the next ask: a read of its own
  // here would leave the cache empty and every ask paying GitHub's second again.
  const cached = await cachedPrsForBranch(cwd, branch, gitHost, { wait: true }).catch(() => undefined)
  const ended = endedAt !== undefined ? Date.parse(endedAt) : NaN
  const stale = cached?.at !== undefined && Number.isFinite(ended) && cached.at < ended
  if (cached?.value !== undefined && !stale) return cached.value
  forgetRequests(cwd, branch)
  return (await cachedPrsForBranch(cwd, branch, gitHost, { wait: true }).catch(() => undefined))?.value
}

/**
 * Whether the branch holds commits on top of the head of its merged or closed request: what the
 * next request is offered on. Asked of git rather than read off the commits, which no longer hold
 * the request's head once it is merged and the default branch is fetched.
 */
async function commitsPast(cwd: string, pr: LinkedPr | undefined, commits: HandoffCommit[], git: GitRunner = nodeGitRunner()): Promise<boolean> {
  const tip = commits[0]?.sha
  const head = pr?.headRefOid
  if (!pr || pr.state === 'OPEN' || !head || !tip || head === tip) return false
  return git(['merge-base', '--is-ancestor', head, tip], cwd).then(
    () => true,
    () => false,
  )
}

/**
 * What the bar offers for the run's request, from what was read. Work left uncommitted comes
 * first, git-branches' Commit: a push or a request would be refused while the checkout is unclean.
 * A branch with no diff, gone, already merged, with no remote, or not on GitHub has no request to
 * open; what is said of each is git-branches'. Nor has one whose requests GitHub did not list.
 */
export async function prHandoffOf(read: PrRead | undefined, carriesOf: (read: PrRead) => Promise<Carries | undefined> = carriedToDefault): Promise<PrHandoff> {
  if (!read) return {}
  const { handoff, pr, movedPast } = read
  if (handoff.landed || (handoff.pendingFiles?.length ?? 0) > 0) return pr ? { pr } : {}
  if (pr && !movedPast) {
    if (pr.state !== 'OPEN' || handoff.merged) return { pr }
    if (pr.armed) return { pr, armed: true }
    // Only where the request's own head is an earlier commit of this branch: a branch that differs
    // from origin because the request was updated on GitHub has nothing to push.
    if (!handoff.pushed && handoff.commits.slice(1).some(commit => commit.sha === pr.headRefOid)) return { pr, update: true }
    return { pr, merge: true }
  }
  if (!handoff.exists || handoff.empty || handoff.merged || !handoff.hasRemote || !read.onGithub) return pr ? { pr } : {}
  // GitHub did not say whether the branch has a request: offering to open one could be offering a second.
  if (read.unread) return pr ? { pr } : {}
  const carries = await carriesOf(read).catch(() => undefined)
  return { ...(pr ? { pr } : {}), open: { pushed: handoff.pushed, branch: handoff.branch, ...(carries ? { carries } : {}) } }
}

/**
 * What a request for the branch would carry beyond the run's own work: the branch measured against
 * the default branch, for a run started from another one (its work is measured from the commit it
 * began at). Nothing when both measures agree, or the branch cannot be measured.
 */
async function carriedToDefault({ at, handoff }: PrRead): Promise<Carries | undefined> {
  if (at.from === undefined || at.branch === undefined) return undefined
  const [state] = await readBranchStates(at.cwd, [at.branch])
  if (!state?.exists || state.base === undefined) return undefined
  const insertions = state.files.reduce((sum, file) => sum + file.insertions, 0)
  const deletions = state.files.reduce((sum, file) => sum + file.deletions, 0)
  if (state.files.length === handoff.files.length && insertions === handoff.insertions && deletions === handoff.deletions) return undefined
  return { base: state.base, commits: state.commits.length, files: state.files.length, insertions, deletions }
}

/** A request changed here (opened, merged): what was read of the branch's requests is read again. */
export function forgetRequests(cwd: string, branch: string | undefined): void {
  forgetPr(cwd, branch)
  if (branch !== undefined) forgetBranchPrs(cwd, branch)
}

/** A title longer than this is cut at a word, as GitHub's list of requests shows one line of it. */
const TITLE_MAX = 72

/**
 * The title and body of a request a person opens for a run, saying what the request does rather
 * than what the run was asked: a scheduled run is asked `/work-queue`, which a reviewer cannot read
 * anything from. Its title is the session's name, as the lists of runs show it, else the name its
 * branch was given (never the run's id, which an unnamed branch carries), else its one commit's
 * subject or its branch, cut short. Its body says what changed, one commit or several: their
 * subjects, oldest first, what one commit's message says past its subject (the `Closes …` lines the
 * agent wrote), and how many files changed by how much. A message git cannot read says nothing more.
 */
export async function requestText(cwd: string, agentId: string, handoff: Handoff, session: { title?: string | undefined } = {}, git: GitRunner = nodeGitRunner()): Promise<{ title: string; body: string }> {
  const footer = `Opened from OpenAgent session \`${agentId}\`.`
  const commits = [...handoff.commits].reverse()
  const only = commits.length === 1 ? commits[0]! : undefined
  // Past the subject, less the co-author lines: the request names its author itself.
  const message = only ? await git(['log', '-1', '--format=%B', only.sha], cwd).catch(() => '') : ''
  const rest = message
    .split('\n')
    .slice(1)
    .filter(line => !/^co-authored-by:/i.test(line))
    .join('\n')
    .trim()
  const named = handoff.name !== undefined && handoff.name !== agentId ? handoff.name : undefined
  const title = shortTitle(session.title?.trim() || named || only?.subject || handoff.branch)
  const files = handoff.files.length
  const changed = files > 0 ? `${files} file${files === 1 ? '' : 's'} changed, +${handoff.insertions} −${handoff.deletions}.` : undefined
  const body = [...commits.map(commit => `- ${commit.subject}`), ...(rest ? ['', rest] : []), ...(changed ? ['', changed] : []), '', footer]
  return { title, body: body.join('\n') }
}

/** `text` on one line, cut at a word to {@link TITLE_MAX} characters. */
function shortTitle(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= TITLE_MAX) return line
  const cut = line.slice(0, TITLE_MAX - 1)
  const word = cut.lastIndexOf(' ')
  return `${(word > TITLE_MAX / 2 ? cut.slice(0, word) : cut).replace(/[\s,.;:–-]+$/, '')}…`
}
