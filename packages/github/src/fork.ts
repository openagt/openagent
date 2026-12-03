import { FORK_NEEDS_WORKFLOW_SCOPE, errorMessage, nodeGitRunner } from '@openagt/git-branches'
import type { GitRunner } from '@openagt/hooks'
import { nodeGhRunner, type GhRunner } from './gh.js'
import { homeUrlFromRemote, pushFork } from './home.js'

// An account that cannot write to the project's repository pushes to its own fork (#1820): a
// session of vikejs/vike as brillout-agent, say. Its branch goes to the fork, made or brought up to
// the project's default branch first, and its pull request goes from there into the project. The
// session's checkout pushes there by itself (its own push address, `git config --worktree`), so
// `branches push`, Open PR and `github open` need nothing more.

/**
 * Where a branch of the checkout is pushed: to origin itself, or to the account's fork, as
 * `owner/repo`; with why the fork could not be brought up to the project, GitHub's line (`behind`),
 * when it could not.
 */
export type PushTarget = { ok: true; fork?: string; behind?: string } | { ok: false; error: string }

/** GitHub refused to bring a fork up to its project for want of the `workflow` scope: the project changed workflow files since. */
export function needsWorkflowScope(behind: string | undefined): boolean {
  return behind !== undefined && /`?workflow`? scope/i.test(behind)
}

/**
 * Where the checkout at `cwd` pushes as the account `gh` works as: nowhere new when it may write
 * to origin's repository, or when its pushes already go elsewhere; else its fork of it, made when
 * it has none (GitHub answers the one it has), brought up to the project's default branch (a push
 * carrying commits the fork lacks is refused for less), and made the checkout's push address when
 * the checkout is a session's own (`point`), never the project's folder, whose pushes are the person's.
 */
export async function pushTarget(cwd: string, opts: { gh?: GhRunner; git?: GitRunner; env?: Record<string, string>; point?: boolean } = {}): Promise<PushTarget> {
  const gh = opts.gh ?? nodeGhRunner()
  const git = opts.git ?? nodeGitRunner()
  const already = await pushFork(cwd, git)
  if (already !== undefined) return { ok: true, fork: already }
  const home = homeUrlFromRemote(await git(['remote', 'get-url', 'origin'], cwd).catch(() => ''))
  if (home === undefined) return { ok: true }
  const slug = home.slice('https://github.com/'.length)
  try {
    const [push, main] = (await gh(['api', `repos/${slug}`, '--jq', '[(.permissions.push // false), .default_branch] | @tsv'], cwd, opts.env)).trim().split('\t')
    if (push === 'true') return { ok: true }
    const fork = (await gh(['api', '-X', 'POST', `repos/${slug}/forks`, '--jq', '.full_name'], cwd, opts.env)).trim()
    if (!/^[^/\s]+\/[^/\s]+$/.test(fork)) return { ok: false, error: `GitHub named no fork of ${slug}` }
    // Brought up to the project: a fork made long ago lacks what the branch is based on. One that cannot be is pushed to as
    // it is, why kept: GitHub refuses it for want of the workflow scope where the project changed workflows since, and then
    // refuses the push for the same scope, which the push's refusal must not blame on the branch.
    const behind = main ? await gh(['api', '-X', 'POST', `repos/${fork}/merge-upstream`, '-f', `branch=${main}`], cwd, opts.env).then(() => undefined, (err: unknown) => errorMessage(err)) : undefined
    if (opts.point && (await isSessionCheckout(cwd, git))) {
      await git(['config', 'extensions.worktreeConfig', 'true'], cwd)
      await git(['config', '--worktree', 'remote.origin.pushurl', `https://github.com/${fork}.git`], cwd)
      if (needsWorkflowScope(behind)) await git(['config', '--worktree', FORK_NEEDS_WORKFLOW_SCOPE, fork], cwd)
      else await git(['config', '--worktree', '--unset-all', FORK_NEEDS_WORKFLOW_SCOPE], cwd).catch(() => undefined)
    }
    return { ok: true, fork, ...(behind !== undefined ? { behind } : {}) }
  } catch (err) {
    return { ok: false, error: `the fork of ${slug} could not be made ready: ${errorMessage(err)}` }
  }
}

/** Whether `cwd` is a checkout of its own (a session's, `git worktree add`), not the project's folder. */
async function isSessionCheckout(cwd: string, git: GitRunner): Promise<boolean> {
  const [own, common] = await Promise.all([git(['rev-parse', '--absolute-git-dir'], cwd), git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd)]).catch(() => ['', ''])
  return own.trim() !== '' && own.trim() !== common.trim()
}
