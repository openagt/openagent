import { projectSessions } from '@openagt/sessions'
import { existsSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { changedNothing } from '@openagt/git-branches'
import { sessionsHome } from '@openagt/local-data'
import { worksInFolder } from '@openagt/sessions/browser'
import { nodeGitRunner, originDefaultBranch, type GitRunner } from '@openagt/git'
import { gitAccountsOf, type MergeLookup } from '@openagt/git/plugin'
import type { RpcHost } from '@openagt/ui/rpc'
import { readFileStatuses, type FileGitStatus } from './status.js'
import { safeRepoPath } from '@openagt/ui/checkout-file'
import { CONTEXT_LINES } from './context-lines.js'
import { NUMSTAT, parseNumstat, readFileChanges, readFileDiff, type FileDiff } from './diff.js'

// What a session changed, for the session page's Changes pane, for as long as git still has it. The session's
// checkout while it exists; once it is reclaimed, the session's branch, local or on origin; once the
// branch is gone too, the commit its pull request merged as, or, for a session its main agent landed,
// the last commit its record kept. A session's record says the commit its own work begins at. A session
// started from a branch other than the default one (a subagent starts from its main agent's) is
// measured from it: measured from the default branch, the other branch's work would read as its
// own. So is a session whose work the default branch already contains: measured from that branch,
// nothing would be left of it.
// A session that ended `done`, `failed`
// or `stopped` on this computer and left no checkout, no branch and no pull request changed nothing:
// its branch went with its checkout because the remote already had everything on it, so the pane
// lists nothing. Any other session is never judged so: one from another
// computer may simply not have its branch here. Every source is read through git by ref in the
// project's own repository, never copied, and never fetched: the pane polls, and a fetch on a poll
// is a network call. A session none of them is left for is gone, and says so.

/**
 * Where a session's work is read from, the commit its changes are measured from (`base`), and
 * whether its committed work is merged: the default branch already has it, or its pull request
 * merged it. A merge commit and a landed commit are merged by what they are.
 */
export type SessionWorkAt =
  | { source: 'checkout'; path: string; base?: string; merged: boolean }
  /** The session works in the project's own folder: what is uncommitted there, its edits and the person's, which nothing tells apart. */
  | { source: 'folder'; path: string }
  | { source: 'branch'; branch: string; ref: string; base?: string; merged: boolean }
  | { source: 'merge'; number: number; ref: string; base?: string }
  /** The session's work was landed and its branch went: the last commit of its work. */
  | { source: 'landed'; ref: string; base?: string }
  /** The session changed nothing. */
  | { source: 'unchanged' }
  /** The session is starting here, its checkout not made yet: nothing is changed yet. */
  | { source: 'starting' }
  /** The session is recorded running elsewhere, or its pull request is still being looked up: a later read knows. */
  | { source: 'pending' }
  | { source: 'gone' }

/** One changed path: what changed, and whether it is committed or only on disk in the checkout. */
export interface FileMark {
  status: FileGitStatus
  committed: boolean
  /** Lines added and removed; absent for a binary file, or one git could not count. */
  added?: number
  removed?: number
}

/**
 * What the pane lists for a session: the paths it changed. `merged` says the session changed something and
 * all of it is merged, nothing left uncommitted: the pane still lists the changes, and says so.
 */
export type ChangesRead =
  | { source: 'checkout'; changes: Record<string, FileMark>; merged: boolean }
  | { source: 'folder'; changes: Record<string, FileMark> }
  | { source: 'branch'; branch: string; changes: Record<string, FileMark>; merged: boolean }
  | { source: 'merge'; number: number; changes: Record<string, FileMark>; merged: boolean }
  | { source: 'landed'; changes: Record<string, FileMark>; merged: boolean }
  | { source: 'unchanged'; changes: Record<string, FileMark> }
  | { source: 'starting'; changes: Record<string, FileMark> }
  | { source: 'pending' }
  | { source: 'gone' }

/** Ask git, answering `''` for a refusal: every read here is one where "no" is an answer. */
function asker(git: GitRunner, cwd: string): (args: string[]) => Promise<string> {
  return async args => (await git(args, cwd).catch(() => '')).trim()
}

/** The commit `ref` names, when this computer has it. */
async function commitOf(ask: (args: string[]) => Promise<string>, ref: string): Promise<string | undefined> {
  return (await ask(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) || undefined
}

/** The name of the project's default branch, as a person says it: `main`, not `origin/main`. */
export async function defaultBranchName(root: string, git: GitRunner = nodeGitRunner()): Promise<string | undefined> {
  return (await defaultBranch(asker(git, root)))?.replace(/^origin\//, '')
}

/** The name of the branch a checkout has out; none for a detached one. */
export async function checkoutBranch(path: string, git: GitRunner = nodeGitRunner()): Promise<string | undefined> {
  const name = await asker(git, path)(['rev-parse', '--abbrev-ref', 'HEAD'])
  return name && name !== 'HEAD' ? name : undefined
}

/** The project's default branch: origin's HEAD, else a local `main` or `master`. */
async function defaultBranch(ask: (args: string[]) => Promise<string>): Promise<string | undefined> {
  const head = await ask(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
  if (head) return head
  for (const name of ['main', 'master']) if (await commitOf(ask, `refs/heads/${name}`)) return name
  return undefined
}

/**
 * What the session's changes are measured from: where `tip` left the default branch, or where it left
 * `from`, the commit the session's record says its own work begins at, when it names one this computer
 * has. The default branch's answer stands while the session left it at or after that commit and its
 * work is not in it yet: what the session took in from the default branch since is then not marked
 * as its own. The record's commit answers otherwise: for work the default branch already
 * contains, where nothing would be left to mark, and for a session that left the default branch
 * before that commit, which is one started from another branch.
 */
async function forkPoint(ask: (args: string[]) => Promise<string>, tip: string, from: string | undefined): Promise<string | undefined> {
  const main = await defaultBranch(ask)
  const start = from !== undefined ? await commitOf(ask, from) : undefined
  const fromMain = main ? (await ask(['merge-base', main, tip])) || undefined : undefined
  if (!start) return fromMain
  const fromStart = (await ask(['merge-base', start, tip])) || undefined
  if (!fromMain || !fromStart) return fromStart ?? fromMain
  if (fromMain === (await commitOf(ask, tip))) return fromStart
  return (await ask(['merge-base', fromStart, fromMain])) === fromStart ? fromMain : fromStart
}

/** Whether the default branch already has `tip`: everything on it is merged. */
async function inDefaultBranch(ask: (args: string[]) => Promise<string>, tip: string): Promise<boolean> {
  const main = await defaultBranch(ask)
  const commit = await commitOf(ask, tip)
  return Boolean(main && commit && (await ask(['merge-base', main, commit])) === commit)
}

/**
 * Where the work of the session's copy `repo` of another repository is: the copy's own folder in the
 * session's folder, a clone on its own branch, measured as a checkout is, from where it left its
 * default branch, with the commit it was made at as the copy names it (git-branches'
 * `openagent.start`). Gone for a name that is no folder's own, and for
 * a copy that is not there any more.
 */
export async function resolveCopyWork(sessionId: string, repo: string, git: GitRunner = nodeGitRunner(), home: string = sessionsHome()): Promise<SessionWorkAt> {
  if (!/^[^./\\][^/\\]*$/.test(repo) || !/^[\w.-]+$/.test(sessionId)) return { source: 'gone' }
  const path = join(home, sessionId, repo)
  if (!existsSync(join(path, '.git'))) return { source: 'gone' }
  // Measured as a checkout is: from where it left its default branch, the commit it was made at
  // weighed in when it names one (a copy made before copies named it does not).
  const ask = asker(git, path)
  const start = (await git(['config', '--get', 'openagent.start'], path).catch(() => '')).trim() || undefined
  const base = await forkPoint(ask, 'HEAD', start)
  return { source: 'checkout', path, ...(base ? { base } : {}), merged: await inDefaultBranch(ask, 'HEAD') }
}

/**
 * Where the session `sessionId` of the project the host reads has its work: its checkout, else its
 * recorded branch (local, then origin's copy), else the commit its recorded pull request merged
 * as, else the commit its record kept when it was landed, else, for a session that changed
 * nothing, the default branch, else gone. A branch the
 * default branch already contains (a true merge) shows no change when the session's record names no
 * start, so there the merge commit is preferred when this computer has it.
 *
 * A checkout and a branch also say whether their committed work is merged: the default branch
 * has their last commit, or, for a branch, its pull request merged at that very commit (a squash
 * leaves the branch outside the default branch; a commit made after the merge is not merged).
 */
export async function resolveSessionWork(host: Pick<RpcHost, 'root' | 'project' | 'caller' | 'plugins'>, sessionId: string, git: GitRunner = nodeGitRunner(), thisHost: string = hostname()): Promise<SessionWorkAt> {
  const root = host.root
  const ask = asker(git, root)
  const [session] = await projectSessions(host).sessions({ ids: [sessionId] }).catch(() => [])
  const facts = session?.facts?.['git-branches']
  // A checkout listed a moment ago may have been reclaimed since, as the session ended: then it is no
  // source, and the session is not starting either: it just ended, and its record may not say so yet.
  const reclaimed = session?.checkout !== undefined && !existsSync(session.checkout)
  if (session?.checkout && !reclaimed) {
    // In the project's own folder the commits are the branch's, the person's: only what is not committed there is shown.
    if (worksInFolder(session.options)) return { source: 'folder', path: session.checkout }
    const inCheckout = asker(git, session.checkout)
    const base = await forkPoint(inCheckout, 'HEAD', facts?.baseCommit)
    return { source: 'checkout', path: session.checkout, ...(base ? { base } : {}), merged: await inDefaultBranch(inCheckout, 'HEAD') }
  }
  // Nothing known of the session yet: it is starting. A session writes its record, then makes its checkout
  // from origin's default branch, seconds after the page that started it opened.
  if (!session) return starting(ask, root, git, undefined)
  const branch = session.branch

  const lookup: MergeLookup | undefined = session.pr && branch !== undefined ? await gitAccountsOf(host.plugins).mergeCommit(root, branch, session.pr.number).catch((): MergeLookup => ({ pending: false })) : undefined
  let onBranch: SessionWorkAt | undefined
  if (branch !== undefined) {
    for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
      const tip = await commitOf(ask, ref)
      if (!tip) continue
      const base = await forkPoint(ask, tip, facts?.baseCommit)
      const merged = (await inDefaultBranch(ask, tip)) || (lookup !== undefined && !lookup.pending && lookup.commit !== undefined && lookup.head === tip)
      onBranch = { source: 'branch', branch, ref: tip, ...(base ? { base } : {}), merged }
      if (base !== tip) return onBranch
      break
    }
  }

  if (session.pr && lookup) {
    const number = session.pr.number
    if (lookup.pending && !onBranch) return { source: 'pending' }
    const ref = !lookup.pending && lookup.commit ? await commitOf(ask, lookup.commit) : undefined
    if (ref) {
      const base = await commitOf(ask, `${ref}^1`)
      return { source: 'merge', number, ref, ...(base ? { base } : {}) }
    }
  }
  if (onBranch) return onBranch
  // Landed: its branch went once its work was merged into its main agent's, and its record kept the last commit.
  const landed = facts?.landed !== undefined ? await commitOf(ask, facts.landed) : undefined
  if (landed) {
    const base = await forkPoint(ask, landed, facts?.baseCommit)
    return { source: 'landed', ref: landed, ...(base ? { base } : {}) }
  }
  // Its branch is gone and nothing else holds its work: the one rule for a session that changed nothing.
  if (changedNothing(session, thisHost)) {
    const main = await defaultBranch(ask)
    if (main && (await commitOf(ask, main))) return { source: 'unchanged' }
  }
  // Recorded running, with no checkout and no branch here yet: still starting, not gone. Here, its
  // checkout is being made from the branch its record names, or origin's default branch; elsewhere,
  // its branch is not here yet.
  if (session.status === 'working') return session.computer === thisHost && !reclaimed ? starting(ask, root, git, session.base) : { source: 'pending' }
  return { source: 'gone' }
}

/**
 * A session starting here: the branch its record says it was told to start from, else origin's default
 * branch, which its checkout is made from (the project's HEAD in a repository with no remote);
 * pending when there is none, or when the branch named is not here.
 */
async function starting(ask: (args: string[]) => Promise<string>, root: string, git: GitRunner, base: string | undefined): Promise<SessionWorkAt> {
  return (await commitOf(ask, base ?? (await originDefaultBranch(root, git)) ?? 'HEAD')) ? { source: 'starting' } : { source: 'pending' }
}

/**
 * A source's committed work: the repository it is read in, the commit its changes are measured
 * from, and its last commit.
 */
interface Span {
  cwd: string
  from: string
  to: string
}

/**
 * Where a source's committed work is read. None for a source with nothing measured: a session that
 * changed nothing, one starting, pending or gone, and one whose start is not known.
 */
function spanOf(root: string, at: SessionWorkAt): Span | undefined {
  if (at.source === 'checkout') return at.base ? { cwd: at.path, from: at.base, to: 'HEAD' } : undefined
  if (at.source === 'branch' || at.source === 'merge' || at.source === 'landed') return at.base ? { cwd: root, from: at.base, to: at.ref } : undefined
  return undefined
}

/** `git diff --name-status` over a span, as marks; a rename reads as a deletion and an addition. */
async function changedPaths(git: GitRunner, { cwd, from, to }: Span): Promise<Record<string, FileMark>> {
  const out = await git(['diff', '--name-status', '--no-renames', '-z', from, to], cwd).catch(() => '')
  const parts = out.split('\0')
  const changes: Record<string, FileMark> = {}
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const code = parts[i]!
    const path = parts[i + 1]!
    if (!code || !path) continue
    changes[path] = { status: code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified', committed: true }
  }
  return changes
}

/** What a span's commits changed, each path with its line counts from `git diff --numstat`; nothing without a span. */
async function committedChanges(git: GitRunner, span: Span | undefined): Promise<Record<string, FileMark>> {
  if (!span) return {}
  const [changes, numstat] = await Promise.all([changedPaths(git, span), git(['diff', ...NUMSTAT, span.from, span.to], span.cwd).catch(() => '')])
  for (const count of parseNumstat(numstat)) {
    const mark = changes[count.path]
    if (mark && !count.binary) changes[count.path] = { ...mark, added: count.added, removed: count.removed }
  }
  return changes
}

/** One file's diff over a span; null for a path the span did not change. */
async function committedFileDiff(git: GitRunner, span: Span, path: string, context: number): Promise<FileDiff | null> {
  const mark = (await changedPaths(git, span))[path]
  return mark ? readFileDiff(span.cwd, path, mark.status, { range: span, context }, git) : null
}

/** What is changed on disk in the checkout at `cwd` and not committed, with line counts. */
export async function pendingChanges(cwd: string, git: GitRunner = nodeGitRunner()): Promise<Record<string, FileMark>> {
  const changes: Record<string, FileMark> = {}
  for (const change of await readFileChanges(cwd, await readFileStatuses(cwd, git), git)) {
    changes[change.path] = { status: change.status, committed: false, ...(change.binary ? {} : { added: change.added, removed: change.removed }) }
  }
  return changes
}

/**
 * The pane's answer for a resolved source. A checkout marks both what the session committed since it
 * forked and what is on disk uncommitted, the uncommitted mark winning a path marked both: it is
 * what the file is now. The project's own folder marks what is uncommitted in it. A branch, a merge or a landed commit marks what the commit changed, all
 * committed. A session that changed nothing, and one starting, mark nothing.
 */
export async function readSessionChanges(root: string, at: SessionWorkAt, git: GitRunner = nodeGitRunner()): Promise<ChangesRead> {
  if (at.source === 'pending' || at.source === 'gone') return at
  if (at.source === 'unchanged' || at.source === 'starting') return { source: at.source, changes: {} }
  if (at.source === 'folder') return { source: 'folder', changes: await pendingChanges(at.path, git) }
  const span = spanOf(root, at)
  if (at.source === 'checkout') {
    const [committed, pending] = await Promise.all([committedChanges(git, span), pendingChanges(at.path, git)])
    const changes: Record<string, FileMark> = { ...committed, ...pending }
    // Merged only with nothing left on disk: uncommitted work is not in the default branch.
    return { source: 'checkout', changes, merged: at.merged && Object.keys(committed).length > 0 && Object.keys(pending).length === 0 }
  }
  const changes = await committedChanges(git, span)
  // A session that changed nothing has nothing merged.
  const merged = (at.source === 'branch' ? at.merged : true) && Object.keys(changes).length > 0
  if (at.source === 'landed') return { source: 'landed', changes, merged }
  return at.source === 'branch' ? { source: 'branch', branch: at.branch, changes, merged } : { source: 'merge', number: at.number, changes, merged }
}

/**
 * One changed file's diff, from the same source the list was read from. In a checkout an
 * uncommitted file diffs as it always has (against its last commit); a committed one diffs from
 * the fork point to the checkout's last commit. On a branch, a merge or a landed commit it is the
 * commit's own change. Null for a path that is unsafe or not changed there.
 */
export async function readSessionFileDiff(root: string, at: SessionWorkAt, path: string, context: number = CONTEXT_LINES, git: GitRunner = nodeGitRunner()): Promise<FileDiff | null> {
  if (!safeRepoPath(path)) return null
  if (at.source === 'checkout' || at.source === 'folder') {
    const pending = (await readFileStatuses(at.path, git))[path]
    if (pending) return readFileDiff(at.path, path, pending, { context }, git)
  }
  const span = spanOf(root, at)
  return span ? committedFileDiff(git, span, path, context) : null
}

/** One commit of a session's work. */
export interface SessionCommit {
  sha: string
  /** Short sha, for display. */
  short: string
  subject: string
  author: string
  /** When it was committed, ISO 8601. */
  date: string
}

/** The most commits a session's list holds: the newest ones. */
const MAX_COMMITS = 200

/** A tree with no file in it, as git names it: what a commit with no parent is measured from. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/**
 * The commits of a session's work, newest first, from the same source its changes are read from: the
 * ones between the commit its changes are measured from and its last commit. Uncommitted work is
 * in no commit, so a checkout's list may be shorter than what the pane lists.
 */
export async function readSessionCommits(root: string, at: SessionWorkAt, git: GitRunner = nodeGitRunner()): Promise<SessionCommit[]> {
  const span = spanOf(root, at)
  if (!span) return []
  const out = await git(['log', `--max-count=${MAX_COMMITS}`, '--format=%H%x1f%h%x1f%s%x1f%an%x1f%cI', `${span.from}..${span.to}`], span.cwd).catch(() => '')
  const commits: SessionCommit[] = []
  for (const line of out.split('\n')) {
    const [sha, short, subject, author, date] = line.split('\x1f')
    if (sha && short && subject !== undefined && author !== undefined && date) commits.push({ sha, short, subject, author, date })
  }
  return commits
}

/**
 * One commit of the session's work as a span of its own, from the commit before it; undefined for a
 * commit that is not one of them: a read names a commit by the id the list gave, and no other
 * commit of the repository is shown.
 */
async function commitSpan(root: string, at: SessionWorkAt, sha: string, git: GitRunner): Promise<Span | undefined> {
  const span = spanOf(root, at)
  if (!span || !/^[0-9a-f]{40}$/.test(sha)) return undefined
  const ask = asker(git, span.cwd)
  if (!(await ask(['rev-list', `${span.from}..${span.to}`])).split('\n').includes(sha)) return undefined
  return { cwd: span.cwd, from: (await commitOf(ask, `${sha}^`)) ?? EMPTY_TREE, to: sha }
}

/** What one commit of the session's work changed, against the commit before it; null for a commit that is not the session's. */
export async function readSessionCommitChanges(root: string, at: SessionWorkAt, sha: string, git: GitRunner = nodeGitRunner()): Promise<Record<string, FileMark> | null> {
  const commit = await commitSpan(root, at, sha, git)
  return commit ? committedChanges(git, commit) : null
}

/** One file's diff in one commit of the session's work; null for a commit that is not the session's, or a path it did not change. */
export async function readSessionCommitFileDiff(root: string, at: SessionWorkAt, sha: string, path: string, context: number = CONTEXT_LINES, git: GitRunner = nodeGitRunner()): Promise<FileDiff | null> {
  if (!safeRepoPath(path)) return null
  const commit = await commitSpan(root, at, sha, git)
  return commit ? committedFileDiff(git, commit, path, context) : null
}
