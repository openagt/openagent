import { hostname } from 'node:os'
import type { OwnedRequest } from '../pull-request.js'
import type { AgentMeta } from './row.js'

// What a row is marked with beside what the session says of itself: what its git host's module read of its pull
// requests, and whether it is another computer's.

/** How a request stands, as its git host's module last read it, and the ones that module found to be a session's. */
type PrStates = {
  get(url: string): { state: NonNullable<AgentMeta['prState']>; title?: string; branch?: string; diff?: { additions: number; deletions: number }; checks?: NonNullable<AgentMeta['prChecks']>; conflictsWith?: string } | undefined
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
export function withPrStates(agents: AgentMeta[], known: PrStates): AgentMeta[] {
  const withRead = agents.map(agent => withSessionsRequests(agent, known.ofSession?.(agent.id) ?? []))
  if (!withRead.some(agent => agent.pr !== undefined || agent.earlierPrs?.length || agent.copyPrs?.length)) return withRead
  // How each stands, with its own lines added and taken out; an earlier one's branch too, which its row names.
  const marked = <T extends { url: string }>(pr: T, branch = false): T & Pick<NonNullable<AgentMeta['earlierPrs']>[number], 'state' | 'title' | 'branch' | 'diff' | 'checks' | 'conflictsWith'> => {
    const read = known.get(pr.url)
    return read ? { ...pr, state: read.state, ...(read.title ? { title: read.title } : {}), ...(read.diff ? { diff: read.diff } : {}), ...(read.checks ? { checks: read.checks } : {}), ...(read.conflictsWith ? { conflictsWith: read.conflictsWith } : {}), ...(branch && read.branch !== undefined ? { branch: read.branch } : {}) } : pr
  }
  return withRead.map(agent => {
    const listed = agent.pr && known.get(agent.pr.url)
    const earlierPrs = agent.earlierPrs?.map(pr => marked(pr, true))
    const copyPrs = agent.copyPrs?.map(pr => marked(pr, pr.branch === undefined))
    const own = listed ? { prState: listed.state, ...(listed.title ? { prTitle: listed.title } : {}), ...(listed.diff ? { prDiff: listed.diff } : {}), ...(listed.checks ? { prChecks: listed.checks } : {}), ...(listed.conflictsWith ? { prConflictsWith: listed.conflictsWith } : {}) } : {}
    return listed || earlierPrs || copyPrs ? { ...agent, ...own, ...(earlierPrs ? { earlierPrs } : {}), ...(copyPrs ? { copyPrs } : {}) } : agent
  })
}

/**
 * A session with the requests its git host's module found to be its own that its record does not
 * name yet: a working session's, whose record names them once it ends. The project's: the one on the
 * branch it is on is its request, the others the ones it opened before, on the branches it left. A
 * copy's (`repo`) goes after that copy's others (#2577).
 */
function withSessionsRequests(agent: AgentMeta, read: readonly { number: number; url: string; branch?: string; repo?: string }[]): AgentMeta {
  const named = new Set([agent.pr?.url, ...(agent.earlierPrs ?? []).map(pr => pr.url), ...(agent.copyPrs ?? []).map(pr => pr.url)])
  const fresh = read.filter(pr => !named.has(pr.url)).sort((a, b) => a.number - b.number)
  if (fresh.length === 0) return agent
  const project = fresh.filter(pr => pr.repo === undefined)
  const own = agent.pr ? undefined : project.find(pr => pr.branch !== undefined && pr.branch === agent.branch)
  const earlier = project.filter(pr => pr !== own).map(({ number, url }) => ({ number, url }))
  const copies = fresh.flatMap(({ number, url, branch, repo }) => (repo !== undefined ? [{ repo, number, url, ...(branch !== undefined ? { branch } : {}) }] : []))
  return {
    ...agent,
    ...(own ? { pr: { number: own.number, url: own.url } } : {}),
    ...(earlier.length > 0 ? { earlierPrs: [...(agent.earlierPrs ?? []), ...earlier] } : {}),
    ...(copies.length > 0 ? { copyPrs: byCopy([...(agent.copyPrs ?? []), ...copies]) } : {}),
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
export function markOtherHost(agent: AgentMeta, thisHost: string = hostname()): AgentMeta {
  if (agent.host === undefined || agent.host === thisHost) return agent
  return { ...agent, otherHost: true }
}
