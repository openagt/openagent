import { latestRefusalLine, mergeLatest, pushCheckout, pushRefusalLine } from '@openagt/git-branches'
import { checkoutRoot, errorMessage, nodeGitRunner, type GitRunner } from '@openagt/git'
import { nodeGhRunner, type GhRunner } from './gh.js'
import { armMerge, type MergeArming, type MergeRefusal, type WatchStarter } from './merge.js'
import { openRequestOf } from './requests.js'
import { pushFork } from './home.js'

/**
 * Opening a pull request (#1820): the agent's own step after its branch is pushed, and
 * OpenAgent's on a person's Open PR. The words are the caller's; a branch that already has an
 * open request gets no second one, and only the merge arming happens. Pushing is the branches
 * package's, this package asks GitHub. A branch pushed to a fork, where origin's push address is
 * one, is opened from that fork.
 *
 * Opened from the checkout on its branch, as an agent opens its own, or answered as open already
 * after it pushed more, the branch first has the latest of the branch it goes into merged in, and
 * is pushed again, as the branches package's push does: a request is never born conflicting
 * (#2885), whether the agent pushed with it or with git. One that conflicts is opened nowhere.
 * A branch pushed by address to a fork the checkout does not push to (`fork`) is opened as it is
 * there: the checkout's own push would go to the project, which refuses it (#3121).
 */

export interface OpenOptions {
  /** The branch; the working directory's current branch when absent. */
  branch?: string
  /** The fork the branch was pushed to, as `owner/repo`, where the checkout's push address does not say it. */
  fork?: string
  /** One line naming what the change does. */
  title: string
  /** What changed, and why. */
  body?: string
  /** The branch the request goes into; the repository's default branch when absent. An open request keeps the one it has. */
  base?: string
  /** Open as a draft. Not with `merge`: a draft cannot be merged. */
  draft?: boolean
  /** Arm the merge: the request lands on its own once its checks pass. */
  merge?: boolean
  /** A person asks, outside any agent's session: the merge is armed whoever opened the issues the request closes. */
  byPerson?: boolean
  git?: GitRunner
  gh?: GhRunner
  watch?: WatchStarter
}

export type OpenOutcome =
  | { ok: true; branch: string; request: { number: number; url: string }; existing: boolean; merge?: MergeArming }
  /** The working directory is on no branch and none was named. */
  | { ok: false; reason: 'no-branch' }
  /** GitHub would not open the request: gh's own line. */
  | { ok: false; reason: 'open-failed'; branch: string; detail: string }
  /** The latest of the branch it goes into conflicts with the branch, in `files`: undone, nothing opened. `detail` says what to do. */
  | { ok: false; reason: 'conflict'; branch: string; base: string; files: string[]; detail: string }
  /** The latest of the branch it goes into could not be merged in for another reason, or the merge pushed: nothing opened. */
  | { ok: false; reason: 'not-pushed'; branch: string; detail: string }
  /** The request is open, but its merge could not be armed. */
  | { ok: false; reason: 'merge-failed'; branch: string; request: { number: number; url: string }; detail: string }
  /** The request is open, and its merge not armed: the issues it closes, or the ruleset, that hold it back. */
  | ({ ok: false; reason: 'merge-refused'; branch: string; request: { number: number; url: string } } & MergeRefusal)

/** The current branch of a directory, or undefined when detached or outside a repository. */
export async function currentBranch(cwd: string, git: GitRunner): Promise<string | undefined> {
  try {
    const name = (await git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)).trim()
    return name && name !== 'HEAD' ? name : undefined
  } catch {
    return undefined
  }
}

/**
 * The branch with the latest of `base` (origin's default branch when none is named) merged in, and
 * pushed when that brought anything or origin lacks its last commit (a branch never pushed, #3093),
 * when `cwd` is a clean checkout on it: what went wrong, else nothing. A checkout with uncommitted
 * work, or on another branch, is left as it is.
 */
async function withLatest(cwd: string, branch: string, base: string | undefined, git: GitRunner): Promise<(OpenOutcome & { ok: false }) | undefined> {
  if ((await currentBranch(cwd, git)) !== branch) return undefined
  const root = await checkoutRoot(cwd, git).catch(() => undefined)
  if (root === undefined || (await git(['status', '--porcelain'], root).then(out => out.trim() !== '', () => true))) return undefined
  const latest = await mergeLatest(root, base, git)
  if (!latest.ok) return latest.reason === 'conflict' ? { ok: false, reason: 'conflict', branch, base: latest.base, files: latest.files, detail: latestRefusalLine(branch, latest) } : { ok: false, reason: 'not-pushed', branch, detail: latestRefusalLine(branch, latest) }
  const tip = (ref: string): Promise<string> => git(['rev-parse', '--verify', '--quiet', ref], root).then(out => out.trim(), () => '')
  // Nothing merged: pushed only when origin was reached and lacks the branch's last commit.
  if (!latest.merged && (!('base' in latest) || (await tip(`refs/remotes/origin/${branch}`)) === (await tip('HEAD')))) return undefined
  const pushed = await pushCheckout(root, git)
  return pushed.ok ? undefined : { ok: false, reason: 'not-pushed', branch, detail: pushRefusalLine(branch, pushed) }
}

/** The number in a request's URL, as gh prints it after `pr create`. */
export function requestNumber(url: string | undefined): number | undefined {
  const match = url?.match(/\/pull\/(\d+)(?:$|[/?#])/)
  return match ? Number(match[1]) : undefined
}

export async function openRequest(cwd: string, opts: OpenOptions): Promise<OpenOutcome> {
  const git = opts.git ?? nodeGitRunner()
  const gh = opts.gh ?? nodeGhRunner()
  const branch = opts.branch ?? (await currentBranch(cwd, git))
  if (!branch) return { ok: false, reason: 'no-branch' }
  const pushesTo = await pushFork(cwd, git)
  const elsewhere = opts.fork !== undefined && opts.fork.toLowerCase() !== pushesTo?.toLowerCase()
  const latest = elsewhere ? undefined : await withLatest(cwd, branch, opts.base, git)
  if (latest !== undefined) return latest

  let request = await openRequestOf(cwd, branch, gh)
  let existing = true
  if (!request) {
    existing = false
    try {
      const fork = opts.fork ?? pushesTo
      const args = ['pr', 'create', '--head', fork !== undefined ? `${fork.split('/')[0]}:${branch}` : branch, '--title', opts.title, '--body', opts.body ?? '']
      if (opts.base !== undefined) args.push('--base', opts.base)
      if (opts.draft && !opts.merge) args.push('--draft')
      const out = await gh(args, cwd)
      const url = out.trim().split('\n').filter(Boolean).at(-1)
      const number = requestNumber(url)
      request = url && number !== undefined ? { number, url } : await openRequestOf(cwd, branch, gh)
      if (!request) return { ok: false, reason: 'open-failed', branch, detail: 'gh printed no pull request URL' }
    } catch (err) {
      const said = errorMessage(err)
      // GitHub's words for a branch it does not have: one never pushed, as from a checkout with uncommitted work, which is not pushed here.
      return { ok: false, reason: 'open-failed', branch, detail: /Head ref must be a branch/i.test(said) ? 'GitHub does not have the branch: commit your work, push it with `branches push`, then open it again' : said }
    }
  }
  if (!opts.merge) return { ok: true, branch, request, existing }
  const merge = await armMerge(cwd, request.number, gh, { ...(opts.watch !== undefined ? { watch: opts.watch } : {}), ...(opts.byPerson ? { byPerson: true } : {}) })
  if (merge.outcome === 'failed') return { ok: false, reason: 'merge-failed', branch, request, detail: merge.error }
  if (merge.outcome === 'refused') return { ok: false, reason: 'merge-refused', branch, request, ...merge.why }
  return { ok: true, branch, request, existing, merge }
}
