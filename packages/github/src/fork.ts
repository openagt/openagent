import { FORK_NEEDS_WORKFLOW_SCOPE, errorMessage, nodeGitRunner } from '@openagt/git-branches'
import { realpath } from 'node:fs/promises'
import { sep } from 'node:path'
import { sessionsHome, type GitRunner } from '@openagt/hooks'
import { nodeGhRunner, type GhRunner } from './gh.js'
import { homeUrlFromRemote, pushFork } from './home.js'

// An account that cannot write to the project's repository pushes to its own fork (#1820): a
// session of vikejs/vike as brillout-agent, say. Its branch goes to the fork, made or brought up to
// the project's default branch first, and its pull request goes from there into the project. The
// session's checkout pushes there by itself (its own push address, `git config --worktree`), so
// `branches push`, Open PR and `github open` need nothing more. A push address in the project's
// shared config is never written here: every session of the project, as any account, reads it.

/**
 * Where a branch of the checkout is pushed: to origin itself, or to the account's fork, as
 * `owner/repo`; with why the fork could not be brought up to the project, GitHub's line (`behind`),
 * when it could not. Or what could not be done, as a clause: whether the account may write to the
 * project could not be asked (GitHub not reached), its pushes could not be pointed at the project,
 * or its fork could not be made ready; only the last says it cannot write there.
 */
export type PushTarget = { ok: true; fork?: string; behind?: string } | { ok: false; error: string }

/** GitHub refused to bring a fork up to its project for want of the `workflow` scope: the project changed workflow files since. */
export function needsWorkflowScope(behind: string | undefined): boolean {
  return behind !== undefined && /`?workflow`? scope/i.test(behind)
}

/**
 * Where the checkout at `cwd` pushes as the account `gh` works as. A push address the checkout
 * already has is kept only where the account may write to it (its own fork, or one it was given):
 * one an agent of another account set in the project's shared config (`remote.origin.pushurl` in
 * its .git/config, which every session of the project reads) would send this account's pushes
 * where they are refused. Else nowhere new when it may write to origin's repository; else its
 * fork of it, made when it has none (GitHub answers the one it has). A fork of the project is
 * brought up to its default branch (a push carrying commits the fork lacks is refused for less).
 * Where the checkout is a session's own (`point`), never the project's folder, whose pushes are
 * the person's, its own config is made to push there, over a shared value.
 */
export async function pushTarget(cwd: string, opts: { gh?: GhRunner; git?: GitRunner; env?: Record<string, string>; point?: boolean } = {}): Promise<PushTarget> {
  const gh = opts.gh ?? nodeGhRunner()
  const git = opts.git ?? nodeGitRunner()
  const home = homeUrlFromRemote(await git(['remote', 'get-url', 'origin'], cwd).catch(() => ''))
  if (home === undefined) return { ok: true }
  const slug = home.slice('https://github.com/'.length)
  const point = opts.point === true && (await isSessionCheckout(cwd, git))
  // Brought up to the project: a fork made long ago lacks what the branch is based on. One that cannot be is pushed to as
  // it is, why kept: GitHub refuses it for want of the workflow scope where the project changed workflows since, and then
  // refuses the push for the same scope, which the push's refusal must not blame on the branch.
  const bringUp = async (fork: string, main: string | undefined): Promise<{ behind?: string }> => {
    const behind = main ? await gh(['api', '-X', 'POST', `repos/${fork}/merge-upstream`, '-f', `branch=${main}`], cwd, opts.env).then(() => undefined, (err: unknown) => errorMessage(err)) : undefined
    if (point) {
      if (needsWorkflowScope(behind)) {
        await git(['config', 'extensions.worktreeConfig', 'true'], cwd)
        await git(['config', '--worktree', FORK_NEEDS_WORKFLOW_SCOPE, fork], cwd)
      } else await git(['config', '--worktree', '--unset-all', FORK_NEEDS_WORKFLOW_SCOPE], cwd).catch(() => undefined)
    }
    return behind !== undefined ? { behind } : {}
  }
  // Unread until GitHub answers: a GitHub not reached says nothing of what the account may do.
  let push: string | undefined
  try {
    const [may, main] = (await gh(['api', `repos/${slug}`, '--jq', '[(.permissions.push // false), .default_branch] | @tsv'], cwd, opts.env)).trim().split('\t')
    push = may
    const already = await pushFork(cwd, git)
    if (already !== undefined) {
      // One GitHub does not show this account, or shows it may not write to, is not its own.
      const [mayPush, parent] = (await gh(['api', `repos/${already}`, '--jq', '[(.permissions.push // false), (.parent.full_name // "")] | @tsv'], cwd, opts.env).catch(() => '')).trim().split('\t')
      if (mayPush === 'true') return { ok: true, fork: already, ...(parent?.toLowerCase() === slug.toLowerCase() ? await bringUp(already, main) : {}) }
    }
    if (push === 'true') {
      // Its pushes go to the project itself, not where another account's push address sends them.
      if (already !== undefined && point) await pushTo(cwd, git, slug)
      return { ok: true }
    }
    const fork = (await gh(['api', '-X', 'POST', `repos/${slug}/forks`, '--jq', '.full_name'], cwd, opts.env)).trim()
    if (!/^[^/\s]+\/[^/\s]+$/.test(fork)) return { ok: false, error: `GitHub named no fork of ${slug}` }
    if (point) await pushTo(cwd, git, fork)
    return { ok: true, fork, ...(await bringUp(fork, main)) }
  } catch (err) {
    const why = errorMessage(err)
    if (push === undefined) return { ok: false, error: `whether your GitHub account can write to ${slug} could not be read from GitHub: ${why}` }
    if (push === 'true') return { ok: false, error: `your pushes could not be pointed at ${slug}: ${why}` }
    return { ok: false, error: `your GitHub account cannot write to ${slug}, and its fork could not be made ready: ${why}` }
  }
}

/** Whether the account `gh` works as may write to `repo` (`owner/repo`) on GitHub: what a push to it and a merge into it take. Throws when GitHub did not answer. */
export async function mayWrite(repo: string, cwd: string, gh: GhRunner, env?: Record<string, string>): Promise<boolean> {
  return (await gh(['api', `repos/${repo}`, '--jq', '.permissions.push // false'], cwd, env)).trim() === 'true'
}

/**
 * The session checkout at `cwd` pushes to `repo` (`owner/repo`), by its own config (`git config
 * --worktree`), never the project's shared one. A push address there is one more of origin's, all
 * of which git pushes to: one the shared config has is set aside first, by an empty value (git 2.46).
 */
async function pushTo(cwd: string, git: GitRunner, repo: string): Promise<void> {
  await git(['config', 'extensions.worktreeConfig', 'true'], cwd)
  await git(['config', '--worktree', '--unset-all', 'remote.origin.pushurl'], cwd).catch(() => undefined)
  const shared = (await git(['config', '--local', '--get-all', 'remote.origin.pushurl'], cwd).catch(() => '')).trim()
  if (shared) await git(['config', '--worktree', '--add', 'remote.origin.pushurl', ''], cwd)
  await git(['config', '--worktree', '--add', 'remote.origin.pushurl', `https://github.com/${repo}.git`], cwd)
}

/**
 * Whether `cwd` is a checkout of a session's own, not the project's folder: its checkout of the
 * project (`git worktree add`), or a copy of a repo in its session's folder, a clone whose config
 * no one else reads (`branches add`, a repo ticked in Context).
 */
async function isSessionCheckout(cwd: string, git: GitRunner): Promise<boolean> {
  const [own, common] = await Promise.all([git(['rev-parse', '--absolute-git-dir'], cwd), git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd)]).catch(() => ['', ''])
  if (own.trim() === '') return false
  if (own.trim() !== common.trim()) return true
  const [dir, home] = await Promise.all([realpath(own.trim()).catch(() => own.trim()), realpath(sessionsHome()).catch(() => undefined)])
  return home !== undefined && dir.startsWith(`${home}${sep}`)
}
