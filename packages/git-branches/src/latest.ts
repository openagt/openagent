import { gitReason, nodeGitRunner, originDefaultBranch, type GitRunner } from '@openagt/git'

/**
 * Bringing the latest base branch into an agent's branch before it is pushed: a pull request goes
 * out with what the base branch holds now, so it is never born conflicting (#2885: the base branch
 * moved while the agent worked, and its pull request conflicted from the moment it was opened). A
 * merge, never a rebase: what was pushed stays as it was.
 *
 * Nothing is left half done: a merge that conflicts is undone and the files it conflicted in are
 * named, for the agent to merge and resolve itself.
 */

export type LatestOutcome =
  /** `merged`: the base branch had commits the branch lacked, and they are merged in now. */
  | { ok: true; base: string; merged: boolean }
  /** Nothing to merge from: no base branch named and origin has no default one, or origin could not be reached (the push says why). */
  | { ok: true; merged: false }
  | { ok: false; reason: 'conflict'; base: string; files: string[] }
  | { ok: false; reason: 'merge-failed'; base: string; detail: string }

/**
 * Merge origin's latest `base` (origin's default branch when none is named) into the branch the
 * clean checkout at `path` is on, fetched first.
 */
export async function mergeLatest(path: string, base?: string, git: GitRunner = nodeGitRunner()): Promise<LatestOutcome> {
  const name = base ?? (await originDefaultBranch(path, git))?.replace(/^origin\//, '')
  if (name === undefined) return { ok: true, merged: false }
  const fetched = await git(['fetch', '--quiet', 'origin', name], path).then(
    () => true,
    () => false,
  )
  if (!fetched) return { ok: true, merged: false }
  const ref = `refs/remotes/origin/${name}`
  const holds = await git(['merge-base', '--is-ancestor', ref, 'HEAD'], path).then(
    () => true,
    () => false,
  )
  if (holds) return { ok: true, base: name, merged: false }
  try {
    // `--ff`: for a person whose git merges only what is straight ahead (`merge.ff=only`), as in `mergeBranch`.
    await git(['merge', '--ff', '--no-edit', '-m', `Merge origin/${name}`, ref], path)
    return { ok: true, base: name, merged: true }
  } catch (err) {
    const files = (await git(['diff', '--name-only', '--diff-filter=U'], path).catch(() => '')).split('\n').filter(Boolean)
    await git(['merge', '--abort'], path).catch(() => {})
    if (files.length > 0) return { ok: false, reason: 'conflict', base: name, files }
    return { ok: false, reason: 'merge-failed', base: name, detail: gitReason(err) }
  }
}

/** Why the latest base branch could not be merged in, as one line for the agent: what to do. */
export function latestRefusalLine(branch: string, outcome: LatestOutcome & { ok: false }): string {
  if (outcome.reason === 'conflict') {
    return `${branch} conflicts with the latest ${outcome.base}, in ${outcome.files.join(', ')}; nothing was pushed. Merge origin/${outcome.base} into it yourself (git merge origin/${outcome.base}), resolve the conflict, commit, check it, then push again`
  }
  return `the latest ${outcome.base} could not be merged into ${branch}: ${outcome.detail}; nothing was pushed`
}
