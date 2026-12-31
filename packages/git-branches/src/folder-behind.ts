import { join } from 'node:path'
import { keptGit, refFiles, gitReason, nodeGitRunner, originDefaultBranch, type GitFolders, type GitRunner, currentBranch } from '@openagt/git'
import { workingInFolder } from '@openagt/sessions/folder'

/** The folder's branch, and how many of the remote's commits it lacks. */
export interface FolderBehind {
  /** The main branch, by its short name (`main`). */
  branch: string
  behind: number
}

/** How long this clone's copy of the remote's main branch counts as fresh, per folder. */
const FRESH_MS = 60_000
/** How long a read waits for the fetch that freshens it; the fetch itself goes on. */
const FETCH_WAIT_MS = 5_000
const fetched = new Map<string, { at: number; done: Promise<boolean> }>()
/** How long after a refresh a read that is asked over and over is answered without waiting for the next one. */
const LATELY_MS = 5 * 60_000
/** When this clone's copy of the remote's main branch was last refreshed, per folder. */
const refreshed = new Map<string, number>()

export interface FolderBehindDeps {
  /** Local git. */
  git?: GitRunner
  /** git for the talk with origin; none where origin is not asked, and the clone's copy is read as it is. */
  origin?: GitRunner | undefined
}

/** The remote's main branch as this clone has it (`origin/main`), when the folder is on that branch. */
async function mainOf(cwd: string, git: GitRunner): Promise<{ ref: string; branch: string } | undefined> {
  const ref = await originDefaultBranch(cwd, git)
  if (ref === undefined) return undefined
  const branch = ref.replace(/^origin\//, '')
  // On another branch the folder is the person's own work in progress: it is not behind, it is elsewhere.
  return (await currentBranch(cwd, git)) === branch ? { ref, branch } : undefined
}

function fetchMain(cwd: string, ref: string, origin: GitRunner, force = false): Promise<boolean> {
  const key = `${cwd}\0${ref}`
  const previous = fetched.get(key)
  if (!force && previous && Date.now() - previous.at < FRESH_MS) return previous.done
  const done = origin(['fetch', '--quiet', '--no-write-fetch-head', 'origin', `+refs/heads/${ref.slice('origin/'.length)}:refs/remotes/${ref}`], cwd)
    .then(() => (refreshed.set(key, Date.now()), true), () => false)
  fetched.set(key, { at: Date.now(), done })
  return done
}

/** Origin's default branch, after a best-effort refresh shared by reads of this clone. */
async function freshOriginMain(cwd: string, deps: FolderBehindDeps = {}): Promise<string | undefined> {
  const ref = await originDefaultBranch(cwd, deps.git)
  if (!ref || !deps.origin) return ref
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      fetchMain(cwd, ref, deps.origin),
      new Promise(resolve => { timer = setTimeout(resolve, FETCH_WAIT_MS).unref() }),
    ])
  } finally {
    clearTimeout(timer)
  }
  return ref
}

/**
 * Origin's default branch for a read a page asks over and over (the commands a message box
 * offers): while this clone's copy was refreshed lately ({@link LATELY_MS}), as the clone has it
 * now, the next refresh going on behind the answer, since each such read waited on the network
 * once a minute, half a second each time, and what landed at origin meanwhile is in the next
 * answer. A copy older than that is refreshed first, as {@link freshOriginMain} does.
 */
export async function originMainRefreshing(cwd: string, deps: FolderBehindDeps = {}): Promise<string | undefined> {
  const ref = await originDefaultBranch(cwd, deps.git)
  if (!ref || !deps.origin) return ref
  const last = refreshed.get(`${cwd}\0${ref}`)
  if (last === undefined || Date.now() - last >= LATELY_MS) return freshOriginMain(cwd, deps)
  void fetchMain(cwd, ref, deps.origin)
  return ref
}

/** How far the project's main checkout is behind its remote's main branch. */
export async function readFolderBehind(cwd: string, deps: FolderBehindDeps = {}): Promise<FolderBehind | undefined> {
  const git = deps.git ?? nodeGitRunner()
  const main = await mainOf(cwd, git)
  if (!main) return undefined
  await freshOriginMain(cwd, deps)
  // Counted again only once the folder's HEAD, its branch or the remote's moved (`keptGit`): every list of what waits asks it of every project.
  const refs = (folders: GitFolders) => [join(folders.own, 'HEAD'), ...refFiles(folders.common, `refs/heads/${main.branch}`), ...refFiles(folders.common, `refs/remotes/${main.ref}`)]
  const behind = Number((await keptGit(git, ['rev-list', '--count', `HEAD..refs/remotes/${main.ref}`], cwd, refs).catch(() => '0')).trim())
  return behind > 0 ? { branch: main.branch, behind } : undefined
}

type Blocked = FolderBehind & { reason: string }
const updating = new Map<string, Promise<Blocked | undefined>>()

/** Keep concurrent launcher reads and starts from racing to update the same checkout. */
export async function syncProjectFolder(cwd: string, deps: FolderBehindDeps = {}): Promise<Blocked | undefined> {
  const active = updating.get(cwd)
  if (active) return active
  const sync = syncFolder(cwd, deps)
  updating.set(cwd, sync)
  try {
    return await sync
  } finally {
    updating.delete(cwd)
  }
}

async function syncFolder(cwd: string, deps: FolderBehindDeps): Promise<Blocked | undefined> {
  const git = deps.git ?? nodeGitRunner()
  const behind = await readFolderBehind(cwd, deps)
  if (!behind) return undefined
  // Its files are not changed under an agent at work in it: the person's own Pull (`updateFolder`) still does.
  if ((await workingInFolder(cwd)).length > 0) return { ...behind, reason: 'Not pulled automatically: a session is working in the folder.' }
  const ref = `refs/remotes/origin/${behind.branch}`
  try {
    const own = (await git(['rev-list', '--count', `${ref}..HEAD`], cwd)).trim() !== '0'
    // A submodule is no change of the person's: an update moves its commit and leaves its files where they were.
    const dirty = (await git(['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=all'], cwd)).trim() !== ''
    const reasons = [dirty ? 'uncommitted changes' : undefined, own ? 'commits that are not on origin' : undefined].filter(Boolean)
    if (reasons.length > 0) return { ...behind, reason: `Not pulled automatically: the folder has ${reasons.join(' and ')}.` }
    if (await currentBranch(cwd, git) !== behind.branch) return undefined
    await git(['merge', '--ff-only', '--no-overwrite-ignore', '--quiet', ref], cwd)
    return undefined
  } catch (error) {
    const reason = /untracked working tree files? would be overwritten/i.test(gitReason(error))
      ? 'Not pulled automatically: it would overwrite an untracked file.'
      : 'Git could not pull automatically.'
    return { ...behind, reason }
  }
}

/**
 * Bring the folder up to its remote's main branch, as this clone has it: a fast-forward only, so
 * nothing of the person's is lost. git refuses, and its words are the answer, where the folder has
 * commits of its own the remote lacks, or uncommitted changes to a file the update changes.
 */
export async function updateFolder(cwd: string, deps: FolderBehindDeps = {}): Promise<{ ok: true } | { ok: false; error: string }> {
  const git = deps.git ?? nodeGitRunner()
  const main = await mainOf(cwd, git)
  if (!main) return { ok: false, error: 'The folder is not on its main branch.' }
  try {
    await git(['merge', '--ff-only', '--quiet', `refs/remotes/${main.ref}`], cwd)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: gitReason(err) }
  }
}

/**
 * A request merged into the remote's main branch, by the dashboard's Merge PR or a session's agent:
 * the folder is brought up to it as part of the merge, so it is never left a commit behind the work
 * it just took in. Only a folder on its main branch with no uncommitted tracked changes, by a fast-forward:
 * a folder elsewhere, with changes, or whose main went its own way, stays, and its notice says so.
 * Answers whether the folder is up to date with the remote's main now.
 */
export async function followMerge(cwd: string, deps: FolderBehindDeps = {}): Promise<boolean> {
  const git = deps.git ?? nodeGitRunner()
  const main = await mainOf(cwd, git).catch(() => undefined)
  if (!main) return false
  if (deps.origin && !(await fetchMain(cwd, main.ref, deps.origin, true))) return false
  if (await syncProjectFolder(cwd, { git }).catch(() => true)) return false
  const same = await git(['rev-list', '--count', `HEAD...refs/remotes/${main.ref}`], cwd).catch(() => '')
  return same.trim() === '0' && await currentBranch(cwd, git) === main.branch
}
