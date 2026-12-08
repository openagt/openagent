import { nodeGitRunner } from './git.js'
import type { GitRunner } from '@openagt/hooks'

/**
 * A branch a session made beside its own checkout, marked with the session's id in the repository's
 * config (`branch.<branch>.openagent-run`): `branches create` and `branches attach` run by an agent
 * make a sibling checkout (`<project>/.branches/agent-y`) that nothing else tells apart from another
 * session's, and the pull request opened from it is the session's all the same (#2577). The config is
 * the repository's, read from every worktree of it; `git branch -m` carries it to the new name, and
 * `git branch -d` drops it.
 */
const RUN_KEY = 'openagent-run'

/** Mark `branch` of the repository at `dir` as the run `id`'s. */
export async function markRunBranch(dir: string, branch: string, id: string, git: GitRunner = nodeGitRunner()): Promise<void> {
  await git(['config', `branch.${branch}.${RUN_KEY}`, id], dir)
}

/** The local branches of the repository at `dir` marked as the run `id`'s; none where git cannot say. */
export async function runBranches(dir: string, id: string, git: GitRunner = nodeGitRunner()): Promise<string[]> {
  const listed = await git(['config', '--get-regexp', `^branch\\..*\\.${RUN_KEY}$`], dir).catch(() => '')
  return listed.split('\n').flatMap(line => {
    const [key = '', value = ''] = line.split(' ')
    const branch = key.slice('branch.'.length, -`.${RUN_KEY}`.length)
    return value.trim() === id && branch !== '' ? [branch] : []
  })
}

/** Every local branch of the repository at `dir`; none where git cannot say. */
export async function localBranches(dir: string, git: GitRunner = nodeGitRunner()): Promise<string[]> {
  const listed = await git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], dir).catch(() => '')
  return listed.split('\n').map(line => line.trim()).filter(Boolean)
}
