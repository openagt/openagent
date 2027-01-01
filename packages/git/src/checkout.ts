import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { gitFoldersOf, keptGit } from './git-kept.js'
import { nodeGitRunner, type GitRunner } from './run.js'

// What one folder git has checked out says of itself: whether it is a checkout, the branch it has out,
// and its uncommitted files.

/**
 * Whether `path` is the root of a git worktree — the main checkout's or a linked one (#1654).
 *
 * Git answers for any directory *inside* a repository, so a `.branches/<agent>` directory that is
 * no longer a worktree (a checkout removed by hand, a marker written after teardown) makes every
 * git command run in it act on the enclosing repo: the user's own checkout, on the user's own
 * branch. The one question that tells the two apart is whether git's top level is this very
 * directory. False on any failure, and the caller leaves the directory alone.
 */
export async function isWorktreeRoot(path: string, git: GitRunner = nodeGitRunner()): Promise<boolean> {
  try {
    // Asked again only once its `.git` changed (`keptGit`): every list of sessions asks it of every checkout.
    const top = (await keptGit(git, ['rev-parse', '--show-toplevel'], path, () => [])).trim()
    if (!top) return false
    // Both sides resolved: macOS's tmpdir sits behind the /var -> /private/var link, and git
    // reports the resolved path.
    return (await realpath(top)) === (await realpath(path))
  } catch {
    return false
  }
}

/**
 * The branch checked out at `path` when `path` is a worktree root (#1654), else `undefined` —
 * the read every consumer of a `.branches/<agent>` directory wants, so none of them can take the
 * enclosing repo's branch for the session's. Read off the checkout's own HEAD, with no git started: a
 * list of sessions asks it of every checkout, a project keeps over a hundred, and two gits for each
 * held the first list after a start for seconds. Only a repository that keeps its refs in a
 * reftable, whose HEAD file names no branch, is asked through git.
 */
export async function worktreeBranch(path: string, git: GitRunner = nodeGitRunner()): Promise<string | undefined> {
  const folders = await gitFoldersOf(path)
  const head = folders && (await readFile(join(folders.own, 'HEAD'), 'utf8').catch(() => undefined))
  const branch = head === undefined ? undefined : /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1]
  if (branch !== REFTABLE_HEAD) return branch
  return (await isWorktreeRoot(path, git)) ? currentBranch(path, git) : undefined
}

/** The branch git writes in the HEAD file of a repository that keeps its refs in a reftable: no branch can have this name. */
const REFTABLE_HEAD = '.invalid'

/**
 * The branch checked out at `path`, or `undefined` when detached / not a repo.
 * Forgiving, like {@link listWorktrees}: callers use it to decide, not to fail.
 */
export async function currentBranch(path: string, git: GitRunner = nodeGitRunner()): Promise<string | undefined> {
  try {
    // Asked again only once the checkout's HEAD changed (`keptGit`).
    const name = (await keptGit(git, ['rev-parse', '--abbrev-ref', 'HEAD'], path, folders => [join(folders.own, 'HEAD')])).trim()
    return name && name !== 'HEAD' ? name : undefined
  } catch {
    return undefined
  }
}

/** The paths of `git status --porcelain`: a rename reads as its new path, a quoted path unquoted. */
export function parsePorcelain(out: string): string[] {
  const paths: string[] = []
  for (const line of out.split('\n')) {
    if (line.length < 4) continue
    let path = line.slice(3)
    const arrow = path.indexOf(' -> ')
    if (arrow !== -1) path = path.slice(arrow + 4)
    if (path.length >= 2 && path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1)
    if (path) paths.push(path)
  }
  return paths
}
