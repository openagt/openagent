import { FORK_NEEDS_WORKFLOW_SCOPE, errorMessage, nodeGitRunner } from '@openagt/git-branches'
import { readFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { sessionsHome } from '@openagt/local-data'
import type { GitRunner } from '@openagt/git'
import { writeFile600 } from './accounts.js'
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

/**
 * The forks GitHub named for one account, kept from one session to the next. Every start of a
 * session, and every message to one that had ended, asked GitHub three things one after the other
 * before its agent came up (may the account write to the project, its fork, the fork brought up):
 * 2 s of the 2.5 s a start took. With its fork kept, its fork is not asked for. Whether the account
 * may write to the project is asked all the same: one given the right since pushes there from then on.
 */
export interface KeptForks {
  /** The account's fork of `repo` (`owner/repo`), as `owner/repo`, when GitHub named it less than {@link FORK_KEPT_MS} ago. */
  of(repo: string): string | undefined
  /** GitHub named `fork` as the account's fork of `repo`; none: what was kept of it no longer holds. */
  keep(repo: string, fork: string | undefined): void
}

/** How long a fork GitHub named is taken as the account's: it is brought up at each session, and GitHub is asked anew the moment that fails. */
export const FORK_KEPT_MS = 24 * 60 * 60_000

/** The forks kept in an account's folder, `dir` (`forks.json`, beside what else is kept of it there). A file that cannot be read or written keeps nothing: GitHub is asked. */
export function keptForksIn(dir: string, now: () => number = Date.now): KeptForks {
  const path = join(dir, 'forks.json')
  const read = (): Record<string, { fork?: unknown; at?: unknown }> => {
    try {
      const kept = JSON.parse(readFileSync(path, 'utf8')) as unknown
      return typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? (kept as Record<string, { fork?: unknown; at?: unknown }>) : {}
    } catch {
      return {}
    }
  }
  return {
    of(repo) {
      const kept = read()[repo.toLowerCase()]
      if (typeof kept?.fork !== 'string' || typeof kept.at !== 'number' || !(now() - kept.at < FORK_KEPT_MS)) return undefined
      return kept.fork
    },
    keep(repo, fork) {
      const { [repo.toLowerCase()]: _was, ...others } = read()
      try {
        writeFile600(path, `${JSON.stringify({ ...others, ...(fork ? { [repo.toLowerCase()]: { fork, at: now() } } : {}) }, null, 2)}\n`)
      } catch {
        // Not kept: the next session asks GitHub again.
      }
    },
  }
}

/** GitHub refused to bring a fork up to its project for want of the `workflow` scope: the project changed workflow files since. */
export function needsWorkflowScope(behind: string | undefined): boolean {
  return behind !== undefined && /`?workflow`? scope/i.test(behind)
}

/**
 * Where the checkout at `cwd` pushes as the account `gh` works as. Whether the account may write to
 * origin's repository is asked first, every time: one given the right since its last session
 * pushes there, and a session's checkout that pushed to its fork until then is pointed back at the
 * project. Else a push address the checkout already has is kept only where the account may write
 * to it (its own fork, or one it was given): one an agent of another account set in the project's
 * shared config (`remote.origin.pushurl` in its .git/config, which every session of the project
 * reads) would send this account's pushes where they are refused. Else its fork of it, made when it
 * has none (GitHub answers the one it has). A fork of the project is brought up to its default
 * branch (a push carrying commits the fork lacks is refused for less). Where the checkout is a
 * session's own (`point`), never the project's folder, whose pushes are the person's, its own
 * config is made to push there, over a shared value.
 */
export async function pushTarget(cwd: string, opts: { gh?: GhRunner; git?: GitRunner; env?: Record<string, string>; point?: boolean; kept?: KeptForks } = {}): Promise<PushTarget> {
  const gh = opts.gh ?? nodeGhRunner()
  const git = opts.git ?? nodeGitRunner()
  const home = homeUrlFromRemote(await git(['remote', 'get-url', 'origin'], cwd).catch(() => ''))
  if (home === undefined) return { ok: true }
  const slug = home.slice('https://github.com/'.length)
  const point = opts.point === true && (await isSessionCheckout(cwd, git))
  // Unread until GitHub answers: a GitHub not reached says nothing of what the account may do.
  let push: string | undefined
  try {
    const [may, main] = (await gh(['api', `repos/${slug}`, '--jq', '[(.permissions.push // false), .default_branch] | @tsv'], cwd, opts.env)).trim().split('\t')
    push = may
    const mayWrite = push === 'true'
    // Brought up to the project: a fork made long ago lacks what the branch is based on. One that cannot be is pushed to as
    // it is, why kept: GitHub refuses it for want of the workflow scope where the project changed workflows since, and then
    // refuses the push for the same scope, which the push's refusal must not blame on the branch.
    const bringUp = async (fork: string): Promise<{ behind?: string }> => {
      const behind = main ? await gh(['api', '-X', 'POST', `repos/${fork}/merge-upstream`, '-f', `branch=${main}`], cwd, opts.env).then(() => undefined, (err: unknown) => errorMessage(err)) : undefined
      if (point) {
        if (needsWorkflowScope(behind)) {
          await git(['config', 'extensions.worktreeConfig', 'true'], cwd)
          await git(['config', '--worktree', FORK_NEEDS_WORKFLOW_SCOPE, fork], cwd)
        } else await git(['config', '--worktree', '--unset-all', FORK_NEEDS_WORKFLOW_SCOPE], cwd).catch(() => undefined)
      }
      return behind !== undefined ? { behind } : {}
    }
    // An account that may write to the project has no fork to keep: one kept while it could not would send its next sessions
    // there, and a later turn of a session that pushed there would keep it again.
    const known = mayWrite ? undefined : opts.kept?.of(slug)
    if (mayWrite && opts.kept?.of(slug) !== undefined) opts.kept.keep(slug, undefined)
    /** `fork` is the account's fork of the project: brought up, and kept for its next session once it was, where the account may not write to the project. */
    const itsFork = async (fork: string): Promise<{ behind?: string }> => {
      const up = await bringUp(fork)
      if (!mayWrite && main && up.behind === undefined) opts.kept?.keep(slug, fork)
      return up
    }
    const already = await pushFork(cwd, git)
    if (mayWrite && (already === undefined || point)) {
      // Its pushes go to the project itself: not where another account's push address sends them, nor to its own fork.
      if (already !== undefined) {
        await pushTo(cwd, git, slug)
        await git(['config', '--worktree', '--unset-all', FORK_NEEDS_WORKFLOW_SCOPE], cwd).catch(() => undefined)
      }
      return { ok: true }
    }
    // Its fork as GitHub named it before, where the checkout pushes nowhere else or there already: brought up, GitHub not
    // asked for it. Where it is not brought up, nothing kept holds: GitHub is asked for it, below.
    if (known !== undefined && (already === undefined || already.toLowerCase() === known.toLowerCase())) {
      if ((await bringUp(known)).behind === undefined) {
        if (already === undefined && point) await pushTo(cwd, git, known)
        return { ok: true, fork: known }
      }
      opts.kept?.keep(slug, undefined)
    }
    if (already !== undefined) {
      // One GitHub does not show this account, or shows it may not write to, is not its own.
      const [mayPush, parent] = (await gh(['api', `repos/${already}`, '--jq', '[(.permissions.push // false), (.parent.full_name // "")] | @tsv'], cwd, opts.env).catch(() => '')).trim().split('\t')
      if (mayPush === 'true') return { ok: true, fork: already, ...(parent?.toLowerCase() === slug.toLowerCase() ? await itsFork(already) : {}) }
    }
    // The project's folder of an account that may write to the project pushes where its person set it.
    if (mayWrite) return { ok: true }
    const fork = (await gh(['api', '-X', 'POST', `repos/${slug}/forks`, '--jq', '.full_name'], cwd, opts.env)).trim()
    if (!/^[^/\s]+\/[^/\s]+$/.test(fork)) return { ok: false, error: `GitHub named no fork of ${slug}` }
    if (point) await pushTo(cwd, git, fork)
    return { ok: true, fork, ...(await itsFork(fork)) }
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
 * of which git pushes to: one the shared config has is set aside first, by an empty value. A git
 * older than 2.46 reads that value as one more address: there the checkout rewrites the shared
 * address to `repo`'s instead (`url.<repo>.insteadOf`), which its fetches from that address follow too.
 */
async function pushTo(cwd: string, git: GitRunner, repo: string): Promise<void> {
  const to = `https://github.com/${repo}.git`
  const own = (...args: string[]): Promise<string> => git(['config', '--worktree', ...args], cwd)
  const lines = (out: string): string[] => out.split('\n').filter(line => line !== '')
  await git(['config', 'extensions.worktreeConfig', 'true'], cwd)
  await own('--unset-all', 'remote.origin.pushurl').catch(() => undefined)
  const rewrites = lines(await own('--name-only', '--get-regexp', REWRITES).catch(() => ''))
  for (const key of new Set(rewrites)) await own('--unset-all', key)
  const shared = lines(await git(['config', '--local', '--get-all', 'remote.origin.pushurl'], cwd).catch(() => ''))
  if (shared.length > 0) await own('--add', 'remote.origin.pushurl', '')
  await own('--add', 'remote.origin.pushurl', to)
  if (shared.length === 0 || (await git(['remote', 'get-url', '--push', '--all', 'origin'], cwd)).trim().split('\n').length === 1) return
  await own('--unset-all', 'remote.origin.pushurl')
  const elsewhere = shared.filter(url => homeUrlFromRemote(url)?.toLowerCase() !== `https://github.com/${repo}`.toLowerCase())
  // git rewrites every address that starts with the one named: origin's own would then be read from `repo` too.
  const read = (await git(['config', '--get', 'remote.origin.url'], cwd)).trim()
  const both = elsewhere.find(url => read.startsWith(url))
  if (both !== undefined) throw new Error(`the project's git config sets ${both} as origin's push address, which a git older than 2.46 cannot set aside for one session: update git, or run \`git config --unset-all remote.origin.pushurl\` in the project's folder`)
  for (const url of new Set(elsewhere)) await own('--add', `url.${to}.insteadOf`, url)
}

/** The rewrites {@link pushTo} writes, by their config key: of an address to one repository's on GitHub. */
const REWRITES = '^url\\.https://github\\.com/[^/]+/[^/]+\\.git\\.insteadof$'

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
