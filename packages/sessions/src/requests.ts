import type { Plugins } from '@openagt/plugins'
import type { SessionPlugin } from './plugin.js'
import type { OwnedRequest, PullRequestCheck, PullRequestState, SessionWithRequests } from './pull-request.js'

// The pull requests of sessions, as the modules of git hosts read them (`SessionPlugin`'s `requests`), for what
// lists sessions: the ones a session's record names, and, while it works, the ones a read found to be its own.

const givenBy = (plugins: Pick<Plugins, 'modules'>) => plugins.modules.flatMap(module => (module as Partial<SessionPlugin>).sessions?.requests ?? [])

/** Every pull request the modules read since the app started, each with the session it is of, where known. */
export function requestsReadBy(plugins: Pick<Plugins, 'modules'>): OwnedRequest[] {
  return givenBy(plugins).flatMap(requests => requests.read())
}

/** Call `listener` each time a pull request the modules read stands otherwise than before, or is found to be a session's, until the answer is called. */
export function onRequestMoved(plugins: Pick<Plugins, 'modules'>, listener: () => void): () => void {
  const stops = givenBy(plugins).map(requests => requests.onMoved(listener))
  return () => stops.forEach(stop => stop())
}

/** One of a session's pull requests, and how it stands as its git host last said; no state for one not read since the app started. */
export interface SessionPullRequest {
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

/**
 * Every pull request of each of `sessions`, by the session's id, each once: the ones it opened
 * before, oldest first, the one its work is on now, then its copies' of other repositories, each
 * copy's together. `read` is what was read of pull requests ({@link requestsReadBy}): how each stands, and the
 * ones found to be a working session's before its record names them. A session with none has no entry.
 */
export function requestsOfSessions(sessions: readonly SessionWithRequests[], read: readonly OwnedRequest[]): Map<string, SessionPullRequest[]> {
  const known = new Map(read.map(pr => [pr.url, pr]))
  const fresh = new Map<string, { number: number; url: string; branch?: string; repo?: string }[]>()
  for (const { url, number, branch, session, repo } of read) {
    if (session === undefined || number === undefined) continue
    fresh.set(session, [...(fresh.get(session) ?? []), { number, url, ...(branch !== undefined ? { branch } : {}), ...(repo !== undefined ? { repo } : {}) }])
  }
  const standing = ({ number, url, repo }: { number: number; url: string; repo?: string }): SessionPullRequest => {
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
