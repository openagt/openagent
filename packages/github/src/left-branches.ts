import { nodeGitRunner, runBranches } from '@openagt/git-branches'
import type { GitRunner } from '@openagt/hooks'

/**
 * The branches a run worked on since a time: the ones its checkout has been on, as its HEAD's reflog
 * says (the ones it moved from and to with `git switch` or `git checkout`, and the old and new names
 * of one renamed), and the ones it made beside its checkout, marked as the run's
 * (`branches create`, `run-branch.ts` in git-branches), which another worktree's reflog never shows.
 * A session that is sent one task after another moves to a new branch for each, or makes a checkout
 * for each, and opens a pull request on each, all in one run: its record then names only the branch
 * it ended on, and these say where its other requests are. A detached HEAD's commit is no branch.
 * Nothing for a checkout git cannot read.
 */
export async function branchesWorked(dir: string, since: string, runId: string, git: GitRunner = nodeGitRunner()): Promise<string[]> {
  const [moved, marked] = await Promise.all([branchesSince(dir, since, git), runBranches(dir, runId, git)])
  return [...new Set([...moved, ...marked])]
}

/** The branches the checkout at `dir` has been on since a time, as its HEAD's reflog says. */
async function branchesSince(dir: string, since: string, git: GitRunner): Promise<string[]> {
  const from = Date.parse(since)
  if (Number.isNaN(from)) return []
  const log = await git(['reflog', 'show', '--date=iso-strict', '--format=%gd%x09%gs', 'HEAD', '--'], dir).catch(() => '')
  const names = new Set<string>()
  // Newest first: the entries before `since` are another run's, or the checkout being made.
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
