import { errorMessage } from '@openagt/git'
import { closedIssues } from './closing.js'
import { nodeGhRunner, type GhRunner } from './gh.js'
import { forbiddingRuleset, type ForbiddingRuleset } from './may-merge.js'
import { mergeNow, NO_CHECKS_GRACE_MS, readPr, spawnMergeWatch } from './merge-watch.js'

/**
 * Landing a pull request (#1820): armed to merge on green where the repository allows GitHub's
 * auto-merge; merged at once where GitHub says the request is already green; where the repository
 * allows no auto-merge, this package's own watcher waits for the checks and merges. Two doors on
 * the same arming: `open --merge`, the agent's, and `merge <number>`, a person's or the scheduler's,
 * which marks a draft ready first.
 *
 * A request that closes an issue opened by someone who cannot write to the project never merges by
 * itself: an agent's arming is refused, whatever its skill says, and a person merges it. Only a
 * person's own (`byPerson`, outside any agent's session) arms it: they looked.
 *
 * Nor is a request armed, a person's either, into a branch a ruleset forbids the account to update:
 * GitHub would refuse it, naming no ruleset (#3225).
 */

/** How arming a merge went. */
export type MergeArming =
  | { outcome: 'auto-armed' | 'merged' | 'watching' }
  | { outcome: 'failed'; error: string }
  | { outcome: 'refused'; why: MergeRefusal }

/** Why a request is not armed: it closes these issues, opened by someone who cannot write to the project, or this ruleset forbids the account to merge it. */
export type MergeRefusal = { issues: OutsidersIssue[] } | { ruleset: ForbiddingRuleset }

/** An issue of the project a request closes, opened by someone who cannot write to the project: `by`, none when GitHub names no one. */
export interface OutsidersIssue {
  number: number
  url: string
  by?: string
}

/** Who asks for the arming: a person, outside any agent's session, is not held back by whose issue it closes. */
export interface ArmOptions {
  watch?: WatchStarter
  byPerson?: boolean
}

/** Start the merge watcher for a request; the default starts this package's own process. For tests. */
export type WatchStarter = (repo: string, number: number) => Promise<void>

/**
 * GitHub's words for "auto-merge is not allowed in this repository" and for "this request can be
 * merged now, so there is nothing to wait for": in "clean status", or in "unstable status", where a
 * check that is not required still runs or failed. Matched loosely on purpose: a rephrase on
 * GitHub's side lands in `failed`, said out loud, never in a wrong merge.
 */
const AUTO_MERGE_OFF = /auto[- ]?merge is not allowed/i
const MERGEABLE_NOW = /(?:clean|unstable) status/i

/** The repository of the request at `url`, as `owner/repo`. */
const projectOf = (url: string): string | undefined => /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\//.exec(url)?.[1]

interface ClosingView {
  url?: unknown
  body?: unknown
  closingIssuesReferences?: { number?: unknown; repository?: { name?: unknown; owner?: { login?: unknown } } }[]
}

/**
 * The project's issues request `number` closes that someone who cannot write to the project opened,
 * lowest number first: GitHub's word on the author's permission, `admin` or `write` (a maintainer
 * counts as one who writes). A pull request a body names is no issue. Throws when GitHub cannot say.
 */
export async function outsidersIssues(repo: string, number: number, gh: GhRunner): Promise<OutsidersIssue[]> {
  const view = JSON.parse(await gh(['pr', 'view', String(number), '--json', 'url,body,closingIssuesReferences'], repo)) as ClosingView
  const project = typeof view.url === 'string' ? projectOf(view.url)?.toLowerCase() : undefined
  const numbers = new Set<number>()
  for (const ref of view.closingIssuesReferences ?? []) {
    if (typeof ref.number === 'number' && `${String(ref.repository?.owner?.login)}/${String(ref.repository?.name)}`.toLowerCase() === project) numbers.add(ref.number)
  }
  // GitHub links what it reads (`closingIssuesReferences`); the body is read too, so a link GitHub has not made yet still counts.
  for (const issue of closedIssues(typeof view.body === 'string' ? view.body : '')) {
    if (issue.repo === undefined || issue.repo.toLowerCase() === project) numbers.add(issue.number)
  }
  if (numbers.size === 0) return []
  if (project === undefined) throw new Error(`GitHub named no repository for pull request ${number}`)
  const writes = new Map<string, Promise<boolean>>()
  const mayWrite = (login: string) => writes.get(login) ?? writes.set(login, gh(['api', `repos/${project}/collaborators/${login}/permission`, '--jq', '.permission'], repo).then(out => ['admin', 'write'].includes(out.trim()))).get(login)!
  const found: OutsidersIssue[] = []
  for (const issue of [...numbers].sort((a, b) => a - b)) {
    const read = JSON.parse(await gh(['api', `repos/${project}/issues/${issue}`, '--jq', '{by: .user.login, url: .html_url, pr: (.pull_request != null)}'], repo)) as { by?: unknown; url?: unknown; pr?: unknown }
    if (read.pr === true) continue
    const by = typeof read.by === 'string' && read.by !== '' ? read.by : undefined
    if (by !== undefined && (await mayWrite(by))) continue
    found.push({ number: issue, url: typeof read.url === 'string' ? read.url : `https://github.com/${project}/issues/${issue}`, ...(by !== undefined ? { by } : {}) })
  }
  return found
}

/** The ruleset that forbids the account to merge request `number` into the branch it goes into. Throws when GitHub cannot say. */
async function rulesetAgainst(repo: string, number: number, gh: GhRunner): Promise<ForbiddingRuleset | undefined> {
  const view = JSON.parse(await gh(['pr', 'view', String(number), '--json', 'url,baseRefName'], repo)) as { url?: unknown; baseRefName?: unknown }
  const project = typeof view.url === 'string' ? projectOf(view.url) : undefined
  return project !== undefined && typeof view.baseRefName === 'string' ? forbiddingRuleset(project, view.baseRefName, repo, gh) : undefined
}

/** Why request `number` is not to be armed, none when nothing holds it back; a person's (`byPerson`) only for a ruleset. Throws when GitHub cannot say whom the issues it closes are by. */
export async function mergeRefusal(repo: string, number: number, gh: GhRunner, byPerson: boolean): Promise<MergeRefusal | undefined> {
  // Rulesets GitHub cannot tell of hold nothing back: it refuses the merge itself where one forbids it.
  const ruleset = await rulesetAgainst(repo, number, gh).catch(() => undefined)
  if (ruleset !== undefined) return { ruleset }
  if (byPerson) return undefined
  const issues = await outsidersIssues(repo, number, gh)
  return issues.length > 0 ? { issues } : undefined
}

/** Why the arming of request `number` is refused, or fails, before it is armed; none when nothing holds it back. */
async function heldBack(repo: string, number: number, gh: GhRunner, byPerson: boolean): Promise<MergeArming | undefined> {
  try {
    const why = await mergeRefusal(repo, number, gh, byPerson)
    return why !== undefined ? { outcome: 'refused', why } : undefined
  } catch (err) {
    return { outcome: 'failed', error: `whether the issues it closes were opened by someone who can write to the project could not be read: ${errorMessage(err)}` }
  }
}

/** Arm request `number`'s merge, unless something holds it back ({@link mergeRefusal}). */
export async function armMerge(repo: string, number: number, gh: GhRunner, opts: ArmOptions = {}): Promise<MergeArming> {
  return (await heldBack(repo, number, gh, opts.byPerson === true)) ?? arm(repo, number, gh, opts)
}

/**
 * What is done in place of a merge at once, where GitHub requires no check and so would merge request `number` though one
 * still runs or failed, or before it lists any, seconds after a push: those are waited for here, and with a failed one only a person merges. None when neither is so,
 * nor where it requires some: those passed then, and the others are not for the merge to wait on.
 */
async function notGreen(repo: string, number: number, gh: GhRunner, { watch = spawnMergeWatch, byPerson }: ArmOptions): Promise<MergeArming | undefined> {
  // With none required, gh fails, and says so.
  const required = await gh(['pr', 'checks', String(number), '--required', '--json', 'name'], repo).then(said => (JSON.parse(said) as unknown[]).length > 0).catch(() => false)
  if (required) return undefined
  const { checks, failed, updatedAt } = await readPr(repo, number, gh)
  if (checks === 'failing' && !byPerson) return { outcome: 'failed', error: `its checks failed: ${failed.join(', ')}` }
  const unlisted = checks === 'none' && updatedAt !== undefined && Date.now() - Date.parse(updatedAt) < NO_CHECKS_GRACE_MS
  if (checks !== 'pending' && !unlisted) return undefined
  await watch(repo, number)
  return { outcome: 'watching' }
}

async function arm(repo: string, number: number, gh: GhRunner, opts: ArmOptions): Promise<MergeArming> {
  try {
    // gh's `--auto` merges at once what GitHub says can be merged, its checks still running or not.
    const mergesNow = ['CLEAN', 'HAS_HOOKS', 'UNSTABLE'].includes(String(await viewed(repo, number, 'mergeStateStatus', gh).catch(() => undefined)))
    const instead = mergesNow ? await notGreen(repo, number, gh, opts) : undefined
    if (instead !== undefined) return instead
    await mergeNow(repo, number, gh, '--auto')
    // gh merges a request that is green already at once, `--auto` or not, and says so in no way
    // its exit tells: GitHub is asked. A request it cannot say of counts as armed, as gh's answer said.
    return (await viewed(repo, number, 'state', gh).catch(() => undefined)) === 'MERGED' ? { outcome: 'merged' } : { outcome: 'auto-armed' }
  } catch (err) {
    const refusal = errorMessage(err)
    try {
      if (MERGEABLE_NOW.test(refusal)) {
        const instead = await notGreen(repo, number, gh, opts)
        if (instead !== undefined) return instead
        await mergeNow(repo, number, gh)
        return { outcome: 'merged' }
      }
      if (AUTO_MERGE_OFF.test(refusal)) {
        await (opts.watch ?? spawnMergeWatch)(repo, number)
        return { outcome: 'watching' }
      }
    } catch (next) {
      return { outcome: 'failed', error: errorMessage(next) }
    }
    return { outcome: 'failed', error: refusal }
  }
}

/** What GitHub says of the request: its `state` (`OPEN`, `MERGED` or `CLOSED`), or its `mergeStateStatus`. */
async function viewed(repo: string, number: number, field: 'state' | 'mergeStateStatus', gh: GhRunner): Promise<unknown> {
  return (JSON.parse(await gh(['pr', 'view', String(number), '--json', field], repo)) as Record<string, unknown>)[field]
}

/** What landing a request did: armed as `open --merge` arms, or why not. */
export type MergeOutcome = MergeArming | { outcome: 'not-open'; state: string }

export interface MergeOptions extends ArmOptions {
  gh?: GhRunner
}

/**
 * Land a pull request: "it is good, land it". A draft is marked ready first, since asking for the
 * merge is the statement that its review happened; then the merge is armed exactly as
 * `open --merge` arms it. A request that is not open is `not-open` with its state: already merged
 * is an answer, not an action.
 */
export async function mergeRequest(repo: string, number: number, opts: MergeOptions = {}): Promise<MergeOutcome> {
  const gh = opts.gh ?? nodeGhRunner()
  let view: { state?: unknown; isDraft?: unknown }
  try {
    view = JSON.parse(await gh(['pr', 'view', String(number), '--json', 'state,isDraft'], repo)) as typeof view
  } catch (err) {
    return { outcome: 'failed', error: errorMessage(err) }
  }
  const state = typeof view.state === 'string' ? view.state : 'OPEN'
  if (state !== 'OPEN') return { outcome: 'not-open', state }
  // Asked before a draft is marked ready: a refused one is left as it was.
  const held = await heldBack(repo, number, gh, opts.byPerson === true)
  if (held !== undefined) return held
  if (view.isDraft === true) {
    try {
      await gh(['pr', 'ready', String(number)], repo)
    } catch (err) {
      return { outcome: 'failed', error: errorMessage(err) }
    }
  }
  return arm(repo, number, gh, opts)
}

/** What closing a request did: closed, or why not. */
export type CloseOutcome = { outcome: 'closed' } | { outcome: 'not-open'; state: string } | { outcome: 'failed'; error: string }

/**
 * Close a pull request without merging it: "this one is not going in". Its branch stays, and it
 * can be reopened on GitHub. A request that is not open is `not-open` with its state, as for a merge.
 */
export async function closeRequest(repo: string, number: number, gh: GhRunner = nodeGhRunner()): Promise<CloseOutcome> {
  try {
    const view = JSON.parse(await gh(['pr', 'view', String(number), '--json', 'state'], repo)) as { state?: unknown }
    const state = typeof view.state === 'string' ? view.state : 'OPEN'
    if (state !== 'OPEN') return { outcome: 'not-open', state }
    await gh(['pr', 'close', String(number)], repo)
    return { outcome: 'closed' }
  } catch (err) {
    return { outcome: 'failed', error: errorMessage(err) }
  }
}
