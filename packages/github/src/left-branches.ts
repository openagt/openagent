import { join } from 'node:path'
import { sessionFolder } from '@openagt/sessions/folder'
import { localBranches, sessionBranches, sessionCopies } from '@openagt/git-branches'
import { sessionsHome } from '@openagt/local-data'
import { nodeGitRunner, type GitRunner } from '@openagt/git'

/**
 * The branches a session worked on since a time: the ones its checkout has been on, as its HEAD's reflog
 * says (the ones it moved from and to with `git switch` or `git checkout`, and the old and new names
 * of one renamed), and the ones it made beside its checkout, marked as the session's
 * (`branches create`, `session-branch.ts` in git-branches), which another worktree's reflog never shows.
 * A session that is sent one task after another moves to a new branch for each, or makes a checkout
 * for each, and opens a pull request on each, all in one session: its record then names only the branch
 * it ended on, and these say where its other requests are. A detached HEAD's commit is no branch.
 * Nothing for a checkout git cannot read.
 */
export async function branchesWorked(dir: string, since: string, sessionId: string, git: GitRunner = nodeGitRunner()): Promise<string[]> {
  const [moved, marked] = await Promise.all([branchesSince(dir, since, git), sessionBranches(dir, sessionId, git)])
  return [...new Set([...moved, ...marked])]
}

/**
 * Every local branch of each of the session `sessionId`'s copies of repos, in the sessions home
 * (`home`): a copy is the session's alone, so a branch in it, its own checkout's or a second
 * checkout's made in it (`branches create`), is the session's (vikejs/vike#3858, #2579). A branch
 * it did not make there (`main`, a contributor's fetched to review it) claims only a request its
 * account opened since it started, as its other branches do. None for a session with no copies.
 */
export async function copyBranches(sessionId: string, git: GitRunner = nodeGitRunner(), home: string = sessionsHome()): Promise<string[]> {
  const folder = sessionFolder(home, sessionId)
  const each = await Promise.all((await sessionCopies(sessionId, home).catch(() => [])).map(name => localBranches(join(folder, name), git)))
  return [...new Set(each.flat())]
}

/** The branches the checkout at `dir` has been on since a time, as its HEAD's reflog says. */
async function branchesSince(dir: string, since: string, git: GitRunner): Promise<string[]> {
  const from = Date.parse(since)
  if (Number.isNaN(from)) return []
  const log = await git(['reflog', 'show', '--date=iso-strict', '--format=%gd%x09%gs', 'HEAD', '--'], dir).catch(() => '')
  const names = new Set<string>()
  // Newest first: the entries before `since` are another session's, or the checkout being made.
  for (const line of log.split('\n')) {
    const [selector = '', subject = ''] = line.split('\t')
    const at = Date.parse(selector.match(/@\{(.+)\}$/)?.[1] ?? '')
    if (Number.isNaN(at)) continue
    if (at < from) break
    const moved = subject.match(/^checkout: moving from (\S+) to (\S+)$/) ?? subject.match(/^Branch: renamed refs\/heads\/(\S+) to refs\/heads\/(\S+)$/)
    for (const name of moved?.slice(1) ?? []) if (name !== 'HEAD' && !/^[0-9a-f]{40,64}$/.test(name)) names.add(name)
  }
  return [...names]
}
