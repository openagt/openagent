import { forgetAddressTips } from './branch-state.js'
import { errorMessage, gitReason, nodeGitRunner, type GitRunner, currentBranch, isWorktreeRoot } from '@openagt/git'
import { mergeLatest } from './latest.js'
import { checkoutOn, worktreeClean } from './worktree.js'

/**
 * Pushing a branch to origin (#1820): the last git step of an agent's work, and the step before
 * whatever the project's git host package does with the branch. This package knows git and nothing
 * beyond it: the pull request, if the project has a git host, is another package's command.
 *
 * One rule before the push: the tree is clean, since what is pushed is what is committed, and
 * nothing is committed on the agent's behalf. The agent's own push brings the latest base branch in
 * first, with a merge (`latest.ts`), so its pull request is never born conflicting: one that
 * conflicts pushes nothing, and the agent merges and resolves it itself.
 *
 * A person pushes a finished agent's branch through the same door, by name (`pushBranchByName`):
 * the agent's checkout when one is still on the branch, under the same clean rule; else the
 * branch itself, pushed when this machine has it, left as it is when only origin does.
 */

/** Why a branch was not pushed. */
export type PushRefusal =
  /** The directory is not a git worktree root. */
  | 'not-a-worktree'
  /** The checkout is on no branch; or, by name, neither this machine nor origin has the branch. */
  | 'no-branch'
  /** The tree holds uncommitted work: commit or delete it first. */
  | 'dirty'
  /** The branch could not be pushed. */
  | 'push-failed'
  /** The latest base branch conflicts with the branch: undone, nothing pushed. */
  | 'conflict'
  /** Git refused to merge the latest base branch in for another reason: undone, nothing pushed. */
  | 'merge-failed'

export type PushOutcome =
  /** `pushed` is false when only origin had the branch: nothing here to push, and nothing missing there. `merged`: the base branch whose latest commits were merged in first. */
  | { ok: true; branch: string; pushed: boolean; merged?: string }
  | { ok: false; reason: 'not-a-worktree' }
  | { ok: false; reason: 'no-branch'; branch?: string }
  | { ok: false; reason: 'dirty'; branch: string; detail?: string }
  /** `forkBehind`: the fork pushes go to, left behind the project for want of the `workflow` scope ({@link FORK_NEEDS_WORKFLOW_SCOPE}). */
  | { ok: false; reason: 'push-failed'; branch: string; detail?: string; forkBehind?: string }
  | { ok: false; reason: 'conflict'; branch: string; base: string; files: string[] }
  | { ok: false; reason: 'merge-failed'; branch: string; base: string; detail: string }

/**
 * The git setting a git host's package leaves in a checkout's own config when the fork its pushes
 * go to could not be brought up to the project for want of the `workflow` scope (the project changed
 * files under .github/workflows since): its value is the fork, as `owner/repo`. A push it then
 * refuses for that scope is refused for the fork's state, not for the branch's own changes.
 */
export const FORK_NEEDS_WORKFLOW_SCOPE = 'openagent.forkNeedsWorkflowScope'

/**
 * Push the branch the checkout at `path` is on, once the checkout is clean. With `latest`, origin's
 * latest `base` (its default branch when none is named) is merged in first.
 */
export async function pushCheckout(path: string, git: GitRunner = nodeGitRunner(), latest?: { base?: string }): Promise<PushOutcome> {
  if (!(await isWorktreeRoot(path, git))) return { ok: false, reason: 'not-a-worktree' }
  const branch = await currentBranch(path, git)
  if (!branch) return { ok: false, reason: 'no-branch' }
  if (!(await worktreeClean(path, git).catch(() => false))) return { ok: false, reason: 'dirty', branch }
  const merged = latest !== undefined ? await mergeLatest(path, latest.base, git) : undefined
  if (merged !== undefined && !merged.ok) return { ...merged, branch }
  // From the checkout itself: its own config may send its pushes elsewhere than the project's folder's (a fork of the account's).
  const pushed = await push(path, branch, git)
  return pushed.ok && merged?.merged && 'base' in merged ? { ...pushed, merged: merged.base } : pushed
}

/**
 * Push a branch by name, from the project: the caller's form, for a person landing a finished
 * agent's work. The checkout under `.branches/` that is on the branch, when one is, is pushed as
 * the agent would push it, its clean rule included. Without one, the branch itself: pushed when
 * this machine has it; left as it is when only `origin` has it (a branch pushed from elsewhere,
 * with nothing here to push). Neither: `no-branch`.
 */
export async function pushBranchByName(repo: string, branch: string, git: GitRunner = nodeGitRunner()): Promise<PushOutcome> {
  const checkout = await checkoutOn(repo, branch, git)
  if (checkout !== undefined) return pushCheckout(checkout, git)
  const local = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], repo).then(out => out.trim() !== '', () => false)
  if (local) return push(repo, branch, git)
  const remote = await git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], repo).then(out => out.trim() !== '', () => false)
  if (!remote) return { ok: false, reason: 'no-branch', branch }
  return { ok: true, branch, pushed: false }
}

/** Push `branch` to origin, from `repo`: pushed, or git's own line on why not, with the fork its config says is behind. */
async function push(repo: string, branch: string, git: GitRunner): Promise<PushOutcome> {
  const pushed = await pushBranch(repo, branch, git)
  if (pushed.ok) {
    forgetAddressTips()
    return { ok: true, branch, pushed: true }
  }
  const behind = (await git(['config', '--get', FORK_NEEDS_WORKFLOW_SCOPE], repo).catch(() => '')).trim()
  return { ok: false, reason: 'push-failed', branch, detail: pushed.error, ...(behind ? { forkBehind: behind } : {}) }
}

/**
 * Push a branch to `origin`. The failure is why git says it was refused ({@link pushReason}), not a stack. No upstream is set:
 * that writes the repository's shared `.git/config`, whose lock a coding agent's own `git config`
 * or `git push -u` in another checkout of the clone would then fail on.
 */
export async function pushBranch(
  repo: string,
  branch: string,
  git: GitRunner = nodeGitRunner(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await git(['push', 'origin', branch], repo)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: pushReason(err) }
  }
}

/** How many of the last lines a `pre-push` hook printed say why it stopped a push, its errors after the rest: a hook's runner ends with a line of its own (husky's "script failed"). */
const HOOK_LINES = 3

/**
 * Why a push was refused, from git's output: the reason on its `! [rejected]` or
 * `! [remote rejected]` line ("refusing to allow an OAuth App to create or update workflow …"),
 * else the first `remote:` line with words in it. With neither, and no error of git's own, the
 * repository's `pre-push` hook stopped it, and the last it printed is why. Else {@link gitReason}.
 * Never git's last line, "error: failed to push some refs", which says only that it failed. A refusal a person can act on
 * is said in plain words with what to do.
 */
export function pushReason(err: unknown): string {
  const linesOf = (text: string): string[] => text.split('\n').map(line => line.trim()).filter(Boolean)
  const lines = linesOf(errorMessage(err))
  const rejected = lines.find(line => /^!\s*\[(?:remote )?rejected\]/.test(line))
  const why = rejected?.match(/\((.+)\)\s*$/)?.[1] ?? rejected ?? lines.find(line => /^remote:\s*\S/i.test(line) && !/^remote:\s*$/i.test(line))?.replace(/^remote:\s*/i, '')
  const failed = lines.findIndex(line => /^error: failed to push some refs/.test(line))
  const before = lines.slice(0, Math.max(0, failed)).filter(line => !line.startsWith('Command failed:'))
  if (why === undefined && failed !== -1 && !before.some(line => /^(fatal|error):/i.test(line))) {
    const { stdout } = err as { stdout?: unknown }
    const printed = [...linesOf(typeof stdout === 'string' ? stdout : ''), ...before].slice(-HOOK_LINES)
    return `The repository's pre-push hook stopped it${printed.length > 0 ? `: ${printed.join(' · ')}` : ''}`
  }
  if (why === undefined) return gitReason(err)
  const workflow = /workflow `([^`]+)` without `workflow` scope/.exec(why)
  if (workflow) {
    return `GitHub refused it: the branch changes the workflow file ${workflow[1]}, and the GitHub login OpenAgent pushes with may not change workflows. Give that login the workflow permission (\`gh auth refresh -s workflow\` in a terminal) and press again, or take the change to ${workflow[1]} out of the branch. (${why})`
  }
  if (/^(?:non-fast-forward|fetch first)$/.test(why)) return `origin's branch has commits this one lacks: fetch and merge them, then push again (${why})`
  // The host's rules declined it, and its own lines say which, and for what: a file too large, a secret and where it is.
  const rules = /\bdeclined\b/.test(why) ? lines.filter(line => /^remote:/i.test(line)).map(line => line.replace(/^remote:\s*(?:error:\s*)?/i, '').replace(/—+/g, '').trim()).filter(line => /\p{L}/u.test(line)) : []
  return rules.length > 0 ? `${why}: ${rules.join(' · ')}` : why
}
