import { hostname } from 'node:os'
import type { OwnedRequest } from '../pull-request.js'
import type { SessionMeta } from './row.js'

// What a row is marked with beside what the session says of itself: what its git host's module read of its pull
// requests, and whether it is another computer's.

/** How a request stands, as its git host's module last read it, and the ones that module found to be a session's. */
type PrStates = {
  get(url: string): { state: NonNullable<SessionMeta['prState']>; title?: string; branch?: string; diff?: { additions: number; deletions: number }; checks?: NonNullable<SessionMeta['prChecks']>; conflictsWith?: string } | undefined
  ofSession?(id: string): readonly { number: number; url: string; branch?: string; repo?: string }[]
}

/** The pull requests `read`, as a row's marks look them up. */
export function requestsKnown(read: readonly OwnedRequest[]): PrStates {
  const at = new Map(read.map(({ additions, deletions, ...pr }) => [pr.url, { ...pr, ...(additions !== undefined && deletions !== undefined ? { diff: { additions, deletions } } : {}) }]))
  return { get: url => at.get(url), ofSession: id => read.filter((pr): pr is OwnedRequest & { number: number } => pr.session === id && pr.number !== undefined) }
}

/**
 * What a session's row marks beside its name, for both lists of sessions, a project's and all projects'
 * together: each session that has a pull request, marked with how the request stands, so its row can
 * show it, and with its title, so the jump finds the session by it, as `known` has the
 * requests. The work it left on this computer is a waiting item of the module
 * that says it (`ui.attention`), which the row shows from there.
 */
export function withPrStates(sessions: SessionMeta[], known: PrStates): SessionMeta[] {
  const withRead = sessions.map(session => withSessionsRequests(session, known.ofSession?.(session.id) ?? []))
  if (!withRead.some(session => session.pr !== undefined || session.earlierPrs?.length || session.copyPrs?.length)) return withRead
  // How each stands, with its own lines added and taken out; an earlier one's branch too, which its row names.
  const marked = <T extends { url: string }>(pr: T, branch = false): T & Pick<NonNullable<SessionMeta['earlierPrs']>[number], 'state' | 'title' | 'branch' | 'diff' | 'checks' | 'conflictsWith'> => {
    const read = known.get(pr.url)
    return read ? { ...pr, state: read.state, ...(read.title ? { title: read.title } : {}), ...(read.diff ? { diff: read.diff } : {}), ...(read.checks ? { checks: read.checks } : {}), ...(read.conflictsWith ? { conflictsWith: read.conflictsWith } : {}), ...(branch && read.branch !== undefined ? { branch: read.branch } : {}) } : pr
  }
  return withRead.map(session => {
    const listed = session.pr && known.get(session.pr.url)
    const earlierPrs = session.earlierPrs?.map(pr => marked(pr, true))
    const copyPrs = session.copyPrs?.map(pr => marked(pr, pr.branch === undefined))
    const own = listed ? { prState: listed.state, ...(listed.title ? { prTitle: listed.title } : {}), ...(listed.diff ? { prDiff: listed.diff } : {}), ...(listed.checks ? { prChecks: listed.checks } : {}), ...(listed.conflictsWith ? { prConflictsWith: listed.conflictsWith } : {}) } : {}
    return listed || earlierPrs || copyPrs ? { ...session, ...own, ...(earlierPrs ? { earlierPrs } : {}), ...(copyPrs ? { copyPrs } : {}) } : session
  })
}

/**
 * A session with the requests its git host's module found to be its own that its record does not
 * name yet: a working session's, whose record names them once it ends. The project's: the one on the
 * branch it is on is its request, the others the ones it opened before, on the branches it left. A
 * copy's (`repo`) goes after that copy's others (#2577).
 */
function withSessionsRequests(session: SessionMeta, read: readonly { number: number; url: string; branch?: string; repo?: string }[]): SessionMeta {
  const named = new Set([session.pr?.url, ...(session.earlierPrs ?? []).map(pr => pr.url), ...(session.copyPrs ?? []).map(pr => pr.url)])
  const fresh = read.filter(pr => !named.has(pr.url)).sort((a, b) => a.number - b.number)
  if (fresh.length === 0) return session
  const project = fresh.filter(pr => pr.repo === undefined)
  const own = session.pr ? undefined : project.find(pr => pr.branch !== undefined && pr.branch === session.branch)
  const earlier = project.filter(pr => pr !== own).map(({ number, url }) => ({ number, url }))
  const copies = fresh.flatMap(({ number, url, branch, repo }) => (repo !== undefined ? [{ repo, number, url, ...(branch !== undefined ? { branch } : {}) }] : []))
  return {
    ...session,
    ...(own ? { pr: { number: own.number, url: own.url } } : {}),
    ...(earlier.length > 0 ? { earlierPrs: [...(session.earlierPrs ?? []), ...earlier] } : {}),
    ...(copies.length > 0 ? { copyPrs: byCopy([...(session.copyPrs ?? []), ...copies]) } : {}),
  }
}

/** A session's copies' requests, each copy's together, oldest first, the copies in the order they first appear. */
function byCopy<T extends { repo: string; number: number }>(prs: readonly T[]): T[] {
  return [...new Set(prs.map(pr => pr.repo))].flatMap(repo => prs.filter(pr => pr.repo === repo).sort((a, b) => a.number - b.number))
}

/**
 * A session another computer's OpenAgent started is marked as from another computer (#1648): a row that looked exactly like
 * one of this OpenAgent's own sent the user reading the archive by hand to learn whose it was. A session
 * with no recorded host predates the field and passes through untouched.
 */
export function markOtherHost(session: SessionMeta, thisHost: string = hostname()): SessionMeta {
  if (session.host === undefined || session.host === thisHost) return session
  return { ...session, otherHost: true }
}
