import { nodeGitRunner, type GitRunner } from '@openagt/git'
// Per-file git status for the Changes pane (#492): the working-tree state of each changed file,
// untracked, modified or deleted. A single `git status --porcelain` read, mapped to repo-relative
// path -> state. Forgiving: a non-repo / failed git yields `{}`.

/**
 * One changed file's git state. `added` is a new file git knows of: one a commit created (a session's
 * committed change, `session.ts`), or one staged and not yet committed (`A` in the index column); a new
 * file git does not know of is `untracked`.
 */
export type FileGitStatus = 'untracked' | 'added' | 'modified' | 'deleted'

/**
 * Read each changed file's status from `git status --porcelain`, keyed by repo-relative path.
 * `??` is untracked, a `D` in either column is deleted, a new file staged (`A` first) is added,
 * anything else reads as modified. A rename is a file gone and one new, as in what a session committed (`session.ts`).
 * A repository of its own in the checkout is one path. Returns `{}` when the path is not a git repo.
 */
export async function readFileStatuses(cwd: string, git: GitRunner = nodeGitRunner()): Promise<Record<string, FileGitStatus>> {
  // Every new file by itself: without it git names a new folder once (`?? newdir/`), which is no file.
  // And names as they are (`-z`): in lines, git quotes one that holds a quote, a tab or a backslash.
  const out = await git(['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames'], cwd).catch(() => '')
  const map: Record<string, FileGitStatus> = {}
  // Each entry is two status columns, a space, then the path it is about: with a slash after it, a repository of its own.
  for (const entry of out.split('\0')) {
    const code = entry.slice(0, 2)
    const path = entry.slice(3).replace(/\/$/, '')
    if (!path) continue
    map[path] = code === '??' ? 'untracked' : code.includes('D') ? 'deleted' : code[0] === 'A' ? 'added' : 'modified'
  }
  return map
}
