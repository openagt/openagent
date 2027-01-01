import { readdir, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner, spellingOfRemote, type GitRunner, parsePorcelain, currentBranch } from '@openagt/git'
import { type GitBranchesFacts, sessionFolder, changedInFolder } from '@openagt/sessions/folder'
import { sessionsHome } from '@openagt/local-data'
import { readBranchStates } from './branch-state.js'
import { copyStart } from './session-folder.js'
import { isCopyName } from './repo-names.js'

// What a finished session produced (#799), as its branch holds it: the commits, the files, where
// the branch stands, the files its checkout left uncommitted. What the bar above the message box
// says of the work and the next steps it offers (Commit, Publish branch, Merge) are read from it.
//
// The read is branch-addressed, not checkout-addressed: the common end state has no checkout left,
// so the branch is the subject and the project's repository only where it is read from, and a
// finished session reads the same whether or not its checkout still exists. Its pull request is the
// git host's question, never asked here.
//
// A session's copies of repos (its Context) are read the same way, each in its own folder in the
// session's folder: the copy's branch, measured from the commit the copy was made at.

/** One commit a session put on its branch. */
export interface HandoffCommit {
  sha: string
  /** Short sha, for display. */
  short: string
  subject: string
}

/** One file the session changed, against the branch point. */
export interface HandoffFile {
  path: string
  insertions: number
  deletions: number
  /** True for a binary file, where line counts are meaningless. */
  binary: boolean
}

/** What a finished session's branch holds, and where it stands. */
export interface Handoff {
  /** The branch the work is on. */
  branch: string
  /** The name the agent gave its work; absent while the session has not named it. */
  name?: string
  /** The branch still exists in the repository (a deleted or never-created one does not). */
  exists: boolean
  /** The branch is gone because the session changed nothing, not because work went. */
  unchanged?: boolean
  /**
   * The session's work was landed: merged into the project's default branch on this computer. Its own
   * branch went with that, and what is read here is what it held, by the last commit its record kept.
   */
  landed?: boolean
  /** What the branch is measured against: the default branch, or the commit the session's own work begins at, when one was found. */
  base?: string
  commits: HandoffCommit[]
  files: HandoffFile[]
  insertions: number
  deletions: number
  /**
   * The session produced nothing to hand off: no commit the base does not have, or commits that
   * net to no change. Said out loud, rather than shown as an empty branch.
   */
  empty: boolean
  /** The repository has a remote to push to at all. */
  hasRemote: boolean
  /** The branch is on the remote and the remote is at the same commit. */
  pushed: boolean
  /** The branch is already merged into the base. */
  merged: boolean
  /**
   * The files the session changed and never committed, read from its own checkout (#1173): not on
   * the branch yet, so not in `commits`. Absent when no checkout is on the branch any more.
   */
  pendingFiles?: string[]
  /** A session's copy of a repo with no remote: the folder it was copied from, where its work goes back to, and whether that folder has the branch already. */
  copiedFrom?: { path: string; hasBranch: boolean }
  /** The session works in the project's own folder: `branch` is the one the folder has out, and `pendingFiles` is all that is uncommitted there, the person's own edits too. */
  inFolder?: true
  /** The person discarded the work at the branch's last commit: it waits on them no more, and its steps are still there to take. */
  setAside?: true
}

/** What is read of a session to find its work: how it stands, the computer it ran on, its branch and its pull request, and what git-branches found out about it. */
export interface WorkedSession {
  status: string
  computer?: string
  branch?: string
  pr?: object
  facts?: { 'git-branches'?: GitBranchesFacts }
}

/** Where a session's work is read: the repository, and the session as it stands there. */
export interface WorkAt {
  /** The repository the branch is read in: the project's, or a copy's. */
  cwd: string
  /** The branch the work is on, else the last commit of work that was landed. */
  branch?: string
  /** The commit the work begins at, where the default branch cannot tell it. */
  from?: string
  landed?: string
  /** The session changed nothing, so a branch it no longer has held nothing. */
  changedNothing: boolean
  /** A copy of a repo: its folder is its own checkout, on the session's branch, where its uncommitted files are. */
  copy?: true
  /** The last commits of the work the person discarded, as the session's record keeps them (`GitBranchesFacts.setAside`). */
  setAside?: readonly string[]
}

/** The names of a session's copies of repos, by name: every folder in its folder that is a repository's top. None for a session with no folder. */
export async function sessionCopies(sessionId: string, home: string = sessionsHome()): Promise<string[]> {
  const folder = sessionFolder(home, sessionId)
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  const names = entries.filter(entry => entry.isDirectory() && isCopyName(entry.name)).map(entry => entry.name)
  const repos = await Promise.all(names.map(async name => ((await isRepository(join(folder, name))) ? name : undefined)))
  return repos.filter((name): name is string => name !== undefined).sort()
}

/** A session's copy of a repo, by its name in the session's folder, and the address of the repository it is a copy of (`github.com/me/shop`): none for a copy of a folder with no remote. */
export interface CopyRepo {
  name: string
  address?: string
}

/** The session's copies of repos, with where each is a copy of, as its `origin` says. */
export async function reposOfCopies(sessionId: string, deps: { home?: string; git?: GitRunner } = {}): Promise<CopyRepo[]> {
  const folder = sessionFolder(deps.home ?? sessionsHome(), sessionId)
  const git = deps.git ?? nodeGitRunner()
  return Promise.all(
    (await sessionCopies(sessionId, deps.home)).map(async name => {
      const origin = (await git(['remote', 'get-url', 'origin'], join(folder, name)).catch(() => '')).trim()
      const address = origin ? spellingOfRemote(origin) : undefined
      return { name, ...(address !== undefined ? { address } : {}) }
    }),
  )
}

async function isRepository(dir: string): Promise<boolean> {
  return stat(join(dir, '.git')).then(() => true, () => false)
}

/**
 * Whether a session changed nothing: it ended on this computer (`here`) with no pull request and nothing
 * landed, so a branch it no longer has held nothing (#1850): its tool deletes a branch with its
 * checkout only when the branch holds nothing.
 */
export function changedNothing(session: WorkedSession, here: string = hostname()): boolean {
  const ended = session.status === 'done' || session.status === 'failed' || session.status === 'stopped'
  return ended && session.computer === here && !session.pr && session.facts?.['git-branches']?.landed === undefined
}

/**
 * Where the session's work is, in the project at `root` (`session` as its host lists it), or in its copy
 * `repo`: the copy's folder, on the branch the copy is on now (its agent renames it), measured from
 * the commit the copy was made at. What the session's record says is the project's own. Nothing for a
 * name that is no copy of this session's, or a copy on no branch.
 */
export async function workAt(root: string, sessionId: string, session: WorkedSession | undefined, repo: string | undefined, deps: { home?: string; git?: GitRunner } = {}): Promise<WorkAt | undefined> {
  const facts = session?.facts?.['git-branches']
  const setAside = facts?.setAside?.length ? { setAside: facts.setAside } : {}
  if (repo === undefined) {
    return {
      ...setAside,
      cwd: root,
      ...(session?.branch !== undefined ? { branch: session.branch } : {}),
      ...(facts?.baseCommit !== undefined ? { from: facts.baseCommit } : {}),
      ...(facts?.landed !== undefined ? { landed: facts.landed } : {}),
      changedNothing: session !== undefined && changedNothing(session),
    }
  }
  if (!isCopyName(repo)) return undefined
  const cwd = join(sessionFolder(deps.home ?? sessionsHome(), sessionId), repo)
  if (!(await isRepository(cwd))) return undefined
  const git = deps.git ?? nodeGitRunner()
  const [branch, start] = await Promise.all([git(['branch', '--show-current'], cwd).then(out => out.trim(), () => ''), copyStart(cwd, git)])
  if (!branch) return undefined
  return { cwd, branch, ...(start !== undefined ? { from: start } : {}), changedNothing: false, copy: true, ...setAside }
}

/**
 * What the session `id`, which works in the project's own folder, has to hand off: the files it
 * changed there that are still uncommitted (`changedInFolder`), and nothing of a branch, which is the person's.
 */
export async function readFolderHandoff(root: string, id: string, git: GitRunner = nodeGitRunner()): Promise<Handoff> {
  const [branch, pendingFiles] = await Promise.all([currentBranch(root, git), changedInFolder(root, id, git)])
  const nothing = { commits: [], files: [], insertions: 0, deletions: 0, empty: true, hasRemote: false, pushed: false, merged: false }
  return { ...nothing, branch: branch ?? 'HEAD', exists: true, inFolder: true, pendingFiles }
}

/** The files a copy's folder holds uncommitted, by their paths; nothing where git cannot say. */
async function copyPending(copy: string, git: GitRunner): Promise<{ pendingFiles?: string[] }> {
  const status = await git(['status', '--porcelain'], copy).catch(() => undefined)
  return status === undefined ? {} : { pendingFiles: parsePorcelain(status) }
}

/**
 * What the session left behind there: its branch's git facts, measured from where its own work
 * began. A session that was landed has no branch left: what it held is read by the last commit its
 * record kept, and the answer says landed. A branch gone because the session changed nothing is said as
 * that, not as lost work. Undefined for a session with neither a branch nor a landed commit.
 */
export async function readHandoff(at: WorkAt, git: GitRunner = nodeGitRunner()): Promise<Handoff | undefined> {
  const ref = at.branch ?? at.landed
  if (ref === undefined) return undefined
  const [found] = await readBranchStates(at.cwd, [ref], git, at.from)
  if (!found) return undefined
  // A copy's checkout is its own folder, which no checkout of a project's is: its uncommitted files are read there.
  const state = at.copy && found.pendingFiles === undefined ? { ...found, ...(await copyPending(at.cwd, git)) } : found
  const commits = state.commits.map(commit => ({ sha: commit.sha, short: commit.sha.slice(0, 7), subject: commit.subject }))
  const files = state.files.map(file => ({ path: file.path, insertions: file.insertions, deletions: file.deletions, binary: file.binary }))
  const handoff: Handoff = {
    branch: ref,
    ...(state.name ? { name: state.name } : {}),
    exists: state.exists,
    ...(state.base ? { base: state.base } : {}),
    commits,
    files,
    insertions: files.reduce((sum, f) => sum + f.insertions, 0),
    deletions: files.reduce((sum, f) => sum + f.deletions, 0),
    // A session that changed nothing is a real outcome, not an error: it gets said, not shown as
    // an empty branch with presses that would push nothing. Commits that net to no change leave
    // nothing to hand off either.
    empty: commits.length === 0 || files.length === 0,
    hasRemote: state.hasRemote,
    pushed: state.pushed,
    merged: state.merged,
    ...(state.pendingFiles ? { pendingFiles: state.pendingFiles } : {}),
    ...(state.copiedFrom ? { copiedFrom: state.copiedFrom } : {}),
    ...(commits[0] !== undefined && at.setAside?.includes(commits[0].sha) ? { setAside: true as const } : {}),
  }
  if (at.landed !== undefined) return { ...handoff, landed: true }
  if (!handoff.exists && at.changedNothing) return { ...handoff, unchanged: true }
  return handoff
}
