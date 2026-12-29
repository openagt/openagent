import type { PullRequestCheck, PullRequestRead, PullRequestState, SessionWithRequests } from '@openagt/sessions'
import { requestsRead, tellPrMoved } from './pulls.js'

// How the pull requests of a session stand, for a module that lists sessions: the ones its record
// names, and, while it works, the ones a read here told are its own before its record names them.

/** One of a session's pull requests, and how it stands as GitHub last said; no state for one not read since the app started. */
export interface SessionRequest {
  number: number
  url: string
  /** The copy of another repository it is of, by the copy's name; none for the session's own project's. */
  repo?: string
  state?: PullRequestState
  /** Its title, once read. */
  title?: string
  /** Its last commit's checks, while it is open. */
  checks?: PullRequestCheck[]
  /** The branch it goes into, while it conflicts with it. */
  conflictsWith?: string
}

/** The requests read as a session's own, by their address: whose each is, and of which of its copies. */
const own = new Map<string, { session: string; repo?: string }>()

/**
 * Keep that the requests `prs` are the session's, each its project's or, with `repo`, that copy's: what a working
 * session opened, which its record names only once it ends. The lists of sessions mark them on its row from then on.
 */
export function keepOwner(session: string, prs: readonly { url: string; repo?: string }[]): void {
  let moved = false
  for (const { url, repo } of prs) {
    const before = own.get(url)
    if (before?.session === session && before.repo === repo) continue
    own.set(url, { session, ...(repo !== undefined ? { repo } : {}) })
    moved = true
  }
  if (moved) tellPrMoved()
}

/** A request read here, and which session's it is, where a read found it to be one's ({@link keepOwner}). */
export interface OwnedRequest extends PullRequestRead {
  session?: string
  /** The session's copy of another repository it is of, by the copy's name; none for its project's. */
  repo?: string
}

/** Every request read here ({@link requestsRead}), each with the session it is of, where known. */
export function ownedRequests(): OwnedRequest[] {
  return requestsRead().map(pr => ({ ...pr, ...own.get(pr.url) }))
}

/**
 * Every pull request of each of `sessions`, by the session's id, each once: the ones it opened
 * before, oldest first, the one its work is on now, then its copies' of other repositories, each
 * copy's together. A session with none has no entry.
 */
export function requestsOfSessions(sessions: readonly SessionWithRequests[], read: readonly PullRequestRead[] = requestsRead()): Map<string, SessionRequest[]> {
  const known = new Map(read.map(pr => [pr.url, pr]))
  const fresh = new Map<string, { number: number; url: string; branch?: string; repo?: string }[]>()
  for (const [url, { session, repo }] of own) {
    const pr = known.get(url)
    if (pr?.number !== undefined) fresh.set(session, [...(fresh.get(session) ?? []), { number: pr.number, url, ...(pr.branch !== undefined ? { branch: pr.branch } : {}), ...(repo !== undefined ? { repo } : {}) }])
  }
  const standing = ({ number, url, repo }: { number: number; url: string; repo?: string }): SessionRequest => {
    const pr = known.get(url)
    return { number, url, ...(repo !== undefined ? { repo } : {}), ...(pr ? { state: pr.state } : {}), ...(pr?.title !== undefined ? { title: pr.title } : {}), ...(pr?.checks ? { checks: [...pr.checks] } : {}), ...(pr?.conflictsWith !== undefined ? { conflictsWith: pr.conflictsWith } : {}) }
  }
  return new Map(
    sessions.flatMap(session => {
      const named = new Set([session.pr, ...(session.earlierPrs ?? []), ...(session.copyPrs ?? [])].map(pr => pr?.url))
      const unnamed = (fresh.get(session.id) ?? []).filter(pr => !named.has(pr.url)).sort((a, b) => a.number - b.number)
      // The one on the branch it is on now is its request; the others it opened before, on branches it left.
      const now = session.pr ?? unnamed.find(pr => pr.repo === undefined && pr.branch !== undefined && pr.branch === session.branch)
      const earlier = [...(session.earlierPrs ?? []), ...unnamed.filter(pr => pr.repo === undefined)].filter(pr => pr.url !== now?.url)
      const copies = byCopy([...(session.copyPrs ?? []), ...unnamed.flatMap(pr => (pr.repo !== undefined ? [{ ...pr, repo: pr.repo }] : []))]).filter(pr => pr.url !== now?.url)
      const all = [...earlier, ...(now ? [now] : []), ...copies].map(standing)
      return all.length > 0 ? [[session.id, all] as const] : []
    }),
  )
}

/** The copies' requests, each copy's together, oldest first, the copies in the order they first appear. */
function byCopy<T extends { repo: string; number: number }>(prs: readonly T[]): T[] {
  return [...new Set(prs.map(pr => pr.repo))].flatMap(repo => prs.filter(pr => pr.repo === repo).sort((a, b) => a.number - b.number))
}
