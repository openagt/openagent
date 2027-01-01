import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BRANCHES_DIR } from '@openagt/sessions/folder'
import { errorMessage } from '@openagt/git'
import { checksGoing, parseChecks } from './checks.js'
import type { GhRunner } from './gh.js'

/**
 * Merge on green where the repository does not allow GitHub auto-merge: a small process of this
 * tool's own that waits for one pull request's checks and merges it once they pass. It holds
 * nothing but the number: the pull request on GitHub is the whole state, so a watcher that dies
 * (a reboot) leaves an open request a person can merge, never a wrong merge.
 */

/** Where a pull request's checks stand, summarised to the question the merge asks. */
export type ChecksState = 'passing' | 'failing' | 'pending' | 'none'

/** How long a pull request with no checks waits for its checks to attach before it counts as green. */
export const NO_CHECKS_GRACE_MS = 2 * 60_000
/** How often the checks are read. */
export const WATCH_EVERY_MS = 60_000
/** How long a watcher waits at most: a suite still pending after this is left to a person. */
export const WATCH_FOR_MS = 6 * 60 * 60_000

/** Under `.branches/`: one log per watched pull request. Not a checkout name, so nothing lists it. */
export const WATCH_LOG_DIR = 'merge-on-green'

export type WatchOutcome =
  | { outcome: 'merged' }
  | { outcome: 'draft' }
  /** Merged or closed by someone else meanwhile. */
  | { outcome: 'closed'; state: string }
  | { outcome: 'checks-failed'; failed: string[] }
  | { outcome: 'timed-out' }
  | { outcome: 'failed'; error: string }

interface PrView {
  state: string
  isDraft: boolean
  checks: ChecksState
  failed: string[]
  /** When something last happened to it, a push too. */
  updatedAt?: string
}

/**
 * One read of the pull request: its state and its checks, GitHub Actions check runs and classic
 * commit statuses alike. Skipped and neutral count as passing, as GitHub's own merge box counts
 * them; a cancelled or timed-out check is not evidence the work is good, so it counts as failed.
 * A read gh cannot answer is `pending`: acting on an unreadable status must never merge.
 */
export async function readPr(repo: string, number: number, gh: GhRunner): Promise<PrView> {
  let parsed: { state: string; isDraft: boolean; statusCheckRollup?: unknown; updatedAt?: string }
  try {
    parsed = JSON.parse(await gh(['pr', 'view', String(number), '--json', 'state,isDraft,statusCheckRollup,updatedAt'], repo)) as typeof parsed
    if (typeof parsed.state !== 'string' || typeof parsed.isDraft !== 'boolean') throw new Error('Missing pull request state')
  } catch {
    return { state: 'OPEN', isDraft: false, checks: 'pending', failed: [] }
  }
  const { state, isDraft, updatedAt } = parsed
  // As the mark counts them: a check run again counts as it ran last, not as the run a newer one cancelled.
  const checks = parseChecks([{ url: '', statusCheckRollup: parsed.statusCheckRollup }])[0]?.checks ?? []
  const failed = checks.filter(check => check.state === 'failed').map(check => check.name)
  return { state, isDraft, checks: checks.length === 0 ? 'none' : failed.length > 0 ? 'failing' : checksGoing(checks) ? 'pending' : 'passing', failed, ...(updatedAt !== undefined ? { updatedAt } : {}) }
}

export interface WatchOptions {
  gh: GhRunner
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  everyMs?: number
  forMs?: number
  graceMs?: number
  log?: (line: string) => void
}

/**
 * Wait for the pull request's checks, then merge it (squash). Red ends the watch with the request
 * left open for a person. Returning to draft, merging or closing ends the watch too. No checks at all is
 * green once the grace has passed: a repository without CI has nothing to wait for.
 */
export async function watchAndMerge(repo: string, number: number, opts: WatchOptions): Promise<WatchOutcome> {
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const log = opts.log ?? (() => {})
  const started = now()
  for (;;) {
    const pr = await readPr(repo, number, opts.gh)
    const elapsed = now() - started
    log(`[github] #${number}: ${pr.isDraft ? 'DRAFT' : pr.state}, checks ${pr.checks}`)
    if (pr.state !== 'OPEN') return { outcome: 'closed', state: pr.state }
    if (pr.isDraft) return { outcome: 'draft' }
    if (pr.checks === 'failing') return { outcome: 'checks-failed', failed: pr.failed }
    if (pr.checks === 'passing' || (pr.checks === 'none' && elapsed >= (opts.graceMs ?? NO_CHECKS_GRACE_MS))) {
      try {
        await mergeNow(repo, number, opts.gh)
        return { outcome: 'merged' }
      } catch (err) {
        return { outcome: 'failed', error: errorMessage(err) }
      }
    }
    if (elapsed >= (opts.forMs ?? WATCH_FOR_MS)) return { outcome: 'timed-out' }
    await sleep(opts.everyMs ?? WATCH_EVERY_MS)
  }
}

/** GitHub's words for a way of merging the repository does not allow. */
const METHOD_OFF = /\b(?:squash merg|merge commits|rebase merg).*not allowed/i

/** Merge request `number`, squashed; where the repository allows no squash, with a merge commit, else rebased. `--auto` among `flags` arms it. */
export async function mergeNow(repo: string, number: number, gh: GhRunner, ...flags: string[]): Promise<void> {
  for (const how of ['--squash', '--merge', '--rebase']) {
    try {
      await gh(['pr', 'merge', String(number), how, ...flags], repo)
      return
    } catch (err) {
      if (how === '--rebase' || !METHOD_OFF.test(errorMessage(err))) throw err
    }
  }
}

/** This package's executable, beside `dist/`. */
const BIN = fileURLToPath(new URL('../bin/github', import.meta.url))

/** The log of each watcher this process started that is still going. */
const going = new Set<string>()

const logOf = (repo: string, number: number): string => join(repo, BRANCHES_DIR, WATCH_LOG_DIR, `${number}.log`)

/** Whether a watcher this process started from `repo` still waits for request `number`: one ends at a red check, a draft or its time, and merges nothing after. */
export const isWatched = (repo: string, number: number): boolean => going.has(logOf(repo, number))

/**
 * Start the watcher for one pull request as its own process, detached, so it outlives the agent
 * that published: `github watch <number>` at the project root, its log under
 * `.branches/merge-on-green/<number>.log`. Resolves once the process exists.
 */
export async function spawnMergeWatch(repo: string, number: number): Promise<void> {
  const log = logOf(repo, number)
  mkdirSync(dirname(log), { recursive: true })
  const fd = openSync(log, 'a')
  const child = spawn(process.execPath, [BIN, 'watch', String(number)], { cwd: repo, detached: true, stdio: ['ignore', fd, fd] })
  closeSync(fd)
  child.unref()
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  going.add(log)
  child.once('exit', () => going.delete(log))
}
