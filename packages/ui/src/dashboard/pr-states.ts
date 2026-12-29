import type { PullRequestCheck, PullRequestDiff, PullRequestRead, PullRequestState } from '@openagt/github'
import { somethingChanged } from './kept-reads.js'

// How pull requests stand, as the modules last read them at their git host (`pullRequestsRead`):
// what the lists of runs mark each run's requests by, and what tells a branch with an open request
// from one waiting on a push. This daemon's memory alone: a request no module has read since it
// started has no state, and its run's row marks none until one does.

const known = new Map<string, PullRequestRead>()
const listeners = new Set<() => void>()

/** What a module read of pull requests: kept, and the lists told when one is read for the first time, or stands otherwise than before, their reads answered fresh then. */
export function pullRequestsRead(prs: readonly PullRequestRead[]): void {
  let moved = false
  for (const pr of prs) {
    if (typeof pr?.url !== 'string') continue
    const before = known.get(pr.url)
    const counted = pr.additions !== undefined && pr.deletions !== undefined
    const checked = pr.checks !== undefined && (JSON.stringify(pr.checks) !== JSON.stringify(before?.checks) || pr.conflictsWith !== before?.conflictsWith)
    if (before?.state !== pr.state || (counted && (before.additions !== pr.additions || before.deletions !== pr.deletions)) || (pr.run !== undefined && pr.run !== before?.run) || checked) moved = true
    // What a later read does not say stays as the read before said it: a project's listing of what waits on the person
    // names its open requests without their numbers, their lines or whose run each is. Replaced whole, a session's
    // request read as its own left its row at each such listing, and came back at its next read (vike #3858, #2577).
    const said = Object.fromEntries(Object.entries(pr).filter(([, value]) => value !== undefined)) as PullRequestRead
    const kept: PullRequestRead = { ...before, ...said }
    // Its lines go together: a read that counted them says both.
    if (!counted && (kept.additions === undefined || kept.deletions === undefined)) {
      delete kept.additions
      delete kept.deletions
    }
    // A read that names a run names its copy, or none: the run's own project's.
    if (pr.run !== undefined && pr.repo === undefined) delete kept.repo
    // Its conflict is said with its checks, in the same read: a read of its checks that does not say one says it has none.
    if (pr.checks !== undefined && pr.conflictsWith === undefined) delete kept.conflictsWith
    // Its checks and its conflict are its open state's: a request merged or closed has none to wait on.
    if (pr.state !== 'open' && pr.state !== 'draft') {
      delete kept.checks
      delete kept.conflictsWith
    }
    known.set(pr.url, kept)
  }
  if (!moved) return
  // The lists read again on it: each is answered as the request stands now, never by what was read before it (kept-reads.ts).
  somethingChanged()
  for (const listener of [...listeners]) listener()
}

/** How the request at `url` stands, as a module last read it, with its branch, its own lines added and taken out, its checks where it said them and the branch it conflicts with; none for one not read. */
export function pullRequestState(url: string): { state: PullRequestState; title?: string; branch?: string; diff?: PullRequestDiff; checks?: PullRequestCheck[]; conflictsWith?: string } | undefined {
  const pr = known.get(url)
  return (
    pr && {
      state: pr.state,
      ...(pr.title !== undefined ? { title: pr.title } : {}),
      ...(pr.branch !== undefined ? { branch: pr.branch } : {}),
      ...(pr.additions !== undefined && pr.deletions !== undefined ? { diff: { additions: pr.additions, deletions: pr.deletions } } : {}),
      ...(pr.checks !== undefined ? { checks: pr.checks } : {}),
      ...(pr.conflictsWith !== undefined ? { conflictsWith: pr.conflictsWith } : {}),
    }
  )
}

/** The requests read as the run `id`'s ({@link PullRequestRead.run}), with their numbers. */
export function requestsOfRun(id: string): (PullRequestRead & { number: number })[] {
  return [...known.values()].filter((pr): pr is PullRequestRead & { number: number } => pr.run === id && typeof pr.number === 'number')
}

/** No request read yet, as when the daemon starts: for a test, which reads its own. */
export function forgetPullRequestStates(): void {
  known.clear()
}

/** The branches an open request is from, as the modules last read them. */
export function requestedBranches(): Set<string> {
  return new Set([...known.values()].flatMap(pr => (pr.branch !== undefined && (pr.state === 'open' || pr.state === 'draft') ? [pr.branch] : [])))
}

/** Call `listener` each time a request is read for the first time or standing otherwise than before (merged, closed, out of draft), until the answer is called. */
export function onPrMoved(listener: () => void): () => void {
  const own = (): void => listener()
  listeners.add(own)
  return () => void listeners.delete(own)
}

