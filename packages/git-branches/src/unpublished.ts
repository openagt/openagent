import { sessionName, type SessionSummary } from '@openagt/sessions'
import type { Handoff } from './handoff.js'
import type { AttentionItem } from '@openagt/ui/plugin'
import type { BranchAhead } from './branch-ahead.js'

/**
 * A finished session's work that never left this computer: the branch it is on, the commits it holds
 * that were never pushed, and the files its checkout left uncommitted. Either count may be 0,
 * never both.
 */
export interface Unpublished {
  branch: string
  commits: number
  uncommitted: number
}

/** How far the project's branches are past their base, measured from `from` when it is given (`readBranchesAhead`). */
export type AheadOf = (branches: readonly string[], from?: string) => Promise<BranchAhead[]>


/**
 * The finished sessions of a project whose work never left this computer (#860), by session id: what every
 * list of what waits says as "Needs commit" and "Needs push", and the list of sessions marks on each row.
 *
 * Only a branch this package made for the session counts. A branch of the person's own is theirs: a
 * session continued on it, or a branch made before the history was rewritten, which is thousands of
 * commits past the base.
 *
 * Files its checkout left uncommitted wait on the person whatever else is true of the branch: the
 * session's next step is to commit them, a pull request or none. Not for a session waiting on its question,
 * which is that session's next step, and which keeps its checkout as it was. The checkout on a branch is
 * the newest session's: a session continued on the branch of an earlier one works in a checkout of its own,
 * and what it leaves there is not the earlier session's.
 *
 * Commits wait when they are the branch's own beyond the base, not in the default branch, never
 * pushed, in a project with a remote to push to, and not discarded: the person set the branch aside
 * at its last commit (`GitBranchesFacts.setAside`), which a commit made since moves on from. A branch pushed once whose copy on the remote is
 * gone since, as a merged pull request's is, left the computer. So did a session with a pull request: its
 * request is what the lists show, and a branch pushed without an upstream reads, once its request
 * merged and the remote's copy went, as never pushed. A pushed branch that waits for a pull request
 * is the git host's to say.
 *
 * Every session is asked, in one quick read (`ahead`: counts, no file lists). A session started from
 * another branch is asked apart, from the commit it started at, or that branch's work would count
 * as its own; a session started from the default branch is counted from it, which already leaves out
 * whatever it took in later, so all such sessions share one read. A session still working is still writing
 * its branch. A read that does not answer for every branch asked throws: "nothing waits" would be
 * a false answer.
 */
export async function unpublishedSessions(sessions: readonly SessionSummary[], ahead: AheadOf): Promise<Map<string, Unpublished>> {
  const finished = sessions.flatMap(session => {
    const branch = session.branch
    return branch === undefined || session.status === 'working' ? [] : [{ session, branch }]
  })
  const found = new Map<string, Unpublished>()
  if (finished.length === 0) return found
  const fromOf = (session: SessionSummary): string | undefined => (session.options?.['git-branches']?.base !== undefined ? session.facts?.['git-branches']?.baseCommit : undefined)
  const asks = new Map<string | undefined, string[]>()
  for (const { session, branch } of finished) asks.set(fromOf(session), [...new Set([...(asks.get(fromOf(session)) ?? []), branch])])
  const counts = new Map<string, BranchAhead>()
  for (const answered of await Promise.all([...asks].map(async ([from, asked]) => ({ from, asked, states: await ahead(asked, from) })))) {
    if (answered.states.length !== answered.asked.length) throw new Error('the branches were not all read')
    for (const state of answered.states) counts.set(`${answered.from ?? ''}\0${state.branch}`, state)
  }
  // The newest session on each branch, working or not: the one whose checkout is on it.
  const newest = new Map<string, SessionSummary>()
  for (const session of sessions) {
    const branch = session.branch
    const known = branch === undefined ? undefined : newest.get(branch)
    if (branch !== undefined && (!known || session.startedAt > known.startedAt)) newest.set(branch, session)
  }
  for (const { session, branch } of finished) {
    const state = counts.get(`${fromOf(session) ?? ''}\0${branch}`)
    if (!state || !state.exists || !state.agent) continue
    const uncommitted = session.status === 'waiting' || newest.get(branch) !== session ? 0 : state.uncommitted
    const own = session.pr === undefined && state.ahead > 0 && !state.merged && !state.gone && state.hasRemote
    const commits = own && !state.pushed && !isSetAside(session, state.tip) ? state.ahead : 0
    if (uncommitted > 0 || commits > 0) found.set(session.id, { branch, commits, uncommitted })
  }
  return found
}

/** What a copy of a repo holds, as its own branch says it (`readHandoff`): the files left uncommitted, and the commits never pushed where it has a remote to push to. */
export type CopyWork = Pick<Handoff, 'pendingFiles' | 'commits' | 'pushed' | 'hasRemote' | 'merged'>

/**
 * The work the sessions left in their copies of other repositories, added to what they left in the
 * project (`unpublishedSessions`): a session's mark counts all of its repos. Only a session started with
 * copies is asked, and not one still working. A copy whose pull request the session's record names
 * waits on the request, not on a push.
 */
export async function withCopies(found: ReadonlyMap<string, Unpublished>, sessions: readonly SessionSummary[], copies: (sessionId: string) => Promise<string[]>, work: (sessionId: string, repo: string) => Promise<CopyWork | undefined>): Promise<Map<string, Unpublished>> {
  const summed = new Map(found)
  const asked = sessions.filter(session => session.status !== 'working' && (session.options?.['git-branches']?.repos?.length ?? 0) > 0)
  await Promise.all(
    asked.map(async session => {
      let uncommitted = 0
      let commits = 0
      for (const repo of await copies(session.id).catch(() => [])) {
        const held = await work(session.id, repo).catch(() => undefined)
        if (!held) continue
        uncommitted += session.status === 'waiting' ? 0 : (held.pendingFiles?.length ?? 0)
        const requested = session.copyPrs?.some(pr => pr.repo === repo) === true
        if (!requested && held.hasRemote && !held.pushed && !held.merged && !isSetAside(session, held.commits[0]?.sha)) commits += held.commits.length
      }
      if (uncommitted === 0 && commits === 0) return
      const own = summed.get(session.id)
      summed.set(session.id, { branch: own?.branch ?? session.branch ?? session.id, commits: (own?.commits ?? 0) + commits, uncommitted: (own?.uncommitted ?? 0) + uncommitted })
    }),
  )
  return summed
}

/** The person discarded the session's work on a branch at `tip`, its last commit: it waits on them no more, until a commit is made on it. */
export function isSetAside(session: SessionSummary, tip: string | undefined): boolean {
  return tip !== undefined && session.facts?.['git-branches']?.setAside?.includes(tip) === true
}

/**
 * What waits on the person in the sessions' work never published, as items (`ui.attention`): files
 * left uncommitted first, since committing them is the session's next step, else commits never pushed.
 * Committing the files is a new step from publishing them, and is said anew once they are.
 */
export function unpublishedItems(sessions: readonly SessionSummary[], found: ReadonlyMap<string, Unpublished>): AttentionItem[] {
  return sessions.flatMap((session): AttentionItem[] => {
    const work = found.get(session.id)
    if (!work) return []
    const left =
      work.uncommitted > 0
        ? { id: `uncommitted:${session.id}`, words: 'Needs commit', detail: counted(work.uncommitted, 'file'), mark: 'changes' as const }
        : { id: `unpushed:${session.id}`, words: 'Needs push', detail: counted(work.commits, 'commit'), mark: 'branch' as const }
    const since = session.endedAt ?? session.startedAt
    return [{ kind: 'waiting', scope: 'session', session: session.id, ...left, title: sessionName(session, work.branch) ?? work.branch, since }]
  })
}

/** `1 file`, `3 commits`. */
function counted(n: number, what: string): string {
  return `${n} ${what}${n === 1 ? '' : 's'}`
}
