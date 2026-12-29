import type { OwnedRequest } from '@openagt/sessions'
import { requestsRead, tellPrMoved } from './pulls.js'

// Which session each pull request read here is of: what github gives sessions of them (`SessionPlugin`'s `requests`).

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

/** Every request read here ({@link requestsRead}), each with the session it is of, where known. */
export function ownedRequests(): OwnedRequest[] {
  return requestsRead().map(pr => ({ ...pr, ...own.get(pr.url) }))
}
