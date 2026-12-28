import { pushedHead } from './pulls.js'
import { forgetAddressTips, pushBranchByName, pushRefusalLine, type PushOutcome } from '@openagt/git-branches'
import type { PushedAs } from '@openagt/git-branches/plugin'
import type { GitRunner } from '@openagt/hooks'
import { cliAnswer } from './host-accounts.js'
import { needsWorkflowScope, type PushTarget } from './fork.js'
import { pushFork } from './home.js'

// A branch a person's press pushes (#2481): Open PR, Update PR, and git-branches' Publish branch
// through `accountAccess`'s `push`. All go the one way: as the account, to the project where it
// may write there, else to its fork, made or brought up to the project first, as `github fork`
// does; with the same refusal lines. Without it, a press from the project's folder, or from a
// checkout whose shared push address another account set, pushed to where it is refused.

/** Where the repository at `cwd` pushes as the account: `github fork`, in this process. */
async function forkStep(cwd: string): Promise<PushTarget> {
  const target = await cliAnswer(['fork'], cwd)
  if (!target.ok) return target
  const { fork, behind } = target.output as { fork?: unknown; behind?: unknown }
  return { ok: true, ...(typeof fork === 'string' ? { fork } : {}), ...(typeof behind === 'string' ? { behind } : {}) }
}

/** Push `branch` of the repository at `cwd` to the fork `fork` by its address: pushed, or git's own line on why not. */
async function pushToFork(cwd: string, branch: string, fork: string, git: GitRunner): Promise<PushOutcome> {
  try {
    await git(['push', '--quiet', `https://github.com/${fork}.git`, `refs/heads/${branch}:refs/heads/${branch}`], cwd)
    // Pushed by its address: what an address was found to have is asked again (`forgetAddressTips`).
    forgetAddressTips()
    return { ok: true, branch, pushed: true }
  } catch (err) {
    return { ok: false, reason: 'push-failed', branch, detail: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Push `branch` of the repository at `cwd` with `git`, git as the account: where the account cannot
 * write to the project, to its fork, made ready first (`target`, `github fork` by default), which a
 * session's checkout then pushes to by itself; from the project's folder, whose pushes are the
 * person's, or a checkout whose push address sends them elsewhere, by the fork's address. Done,
 * with the fork; or why not, as a line for a person.
 */
export async function pushAsAccount(cwd: string, branch: string, git: GitRunner, target: (cwd: string) => Promise<PushTarget> = forkStep): Promise<PushedAs> {
  const where = await target(cwd)
  if (!where.ok) return where
  const { fork, behind } = where
  const tried = fork !== undefined && (await pushFork(cwd, git))?.toLowerCase() !== fork.toLowerCase() ? await pushToFork(cwd, branch, fork, git) : await pushBranchByName(cwd, branch, git)
  // A fork GitHub would not bring up for want of the workflow scope: the push's refusal for that scope says so.
  const pushed = !tried.ok && tried.reason === 'push-failed' && fork !== undefined && needsWorkflowScope(behind) ? { ...tried, forkBehind: fork } : tried
  if (!pushed.ok) return { ok: false, error: pushRefusalLine(branch, pushed, undefined) }
  // Its request's checks are of the old head until GitHub says this one: read again at once.
  const head = (await git(['rev-parse', '--verify', '-q', `refs/heads/${branch}`], cwd).catch(() => '')).trim()
  if (head !== '') await pushedHead(cwd, branch, head)
  return { ok: true, ...(fork !== undefined ? { fork } : {}) }
}
