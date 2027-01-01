import type { ComponentType } from 'react'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import type { SessionMeta } from '../../src/rows/row.js'
import type { PullRequestCheck } from '../../src/pull-request.js'
import type { UiChatPartProps } from './places.js'

/** How a session's pull request stands, as the git host last said. */
export type PrState = NonNullable<SessionMeta['prState']>

/**
 * A session's pull request, one glyph per state in the git host's own colours, wherever the session's
 * request is marked (its row in the sidebar, the labels under its message box), so a list of sessions
 * says which have work waiting for review and which landed without opening one. Each state has its
 * own shape too, for a reader who cannot tell the colours apart. A request whose state is not
 * known, older than the git host lists or not read yet, has no mark: a plain one read as one more
 * state. Its number is still said.
 */
export const PR_MARKS: Record<PrState, { Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; tone: string; word: string }> = {
  open: { Icon: GitPullRequest, tone: 'text-success', word: 'open' },
  draft: { Icon: GitPullRequestDraft, tone: 'text-muted-foreground', word: 'draft' },
  merged: { Icon: GitMerge, tone: 'text-merged', word: 'merged' },
  closed: { Icon: GitPullRequestClosed, tone: 'text-danger', word: 'closed' },
}

/** A request's state as the git host spells it (`OPEN`, `MERGED`, `CLOSED`) or as a mark names it (`draft`), as a mark's; none for one not known. */
export function prStateOf(hostState: string): PrState | undefined {
  const state = hostState.toLowerCase()
  return state === 'open' || state === 'draft' || state === 'merged' || state === 'closed' ? state : undefined
}

/** One of a session's pull requests, and how it stands when the git host said, with its checks and its conflict while it is open; no state for one not read. */
export interface SessionPr {
  number: number
  url: string
  /** The copy of another repository it is of, by the copy's name; none for the session's own project's. */
  repo?: string | undefined
  state?: PrState | undefined
  checks?: PullRequestCheck[] | undefined
  conflictsWith?: string | undefined
}

/**
 * A session's pull requests, the earlier ones first and each once: the ones it opened before, the one
 * its record names now, then its copies' of other repositories, each with how it stands as the
 * list of sessions marks it. Every mark of a session's requests reads them here (its row in the sidebar,
 * the labels under its message box), so a merge turns them all at once.
 */
export function sessionPrs(session: Pick<SessionMeta, 'pr' | 'prState' | 'prChecks' | 'prConflictsWith' | 'earlierPrs' | 'copyPrs'>): SessionPr[] {
  const own = session.pr
  const marked = ({ number, url, repo, state, checks, conflictsWith }: SessionPr): SessionPr => ({ number, url, ...(repo !== undefined ? { repo } : {}), ...(state ? { state } : {}), ...(checks ? { checks } : {}), ...(conflictsWith ? { conflictsWith } : {}) })
  const others = (prs: readonly SessionPr[] | undefined): SessionPr[] => (prs ?? []).filter(pr => pr.url !== own?.url).map(marked)
  return [...others(session.earlierPrs), ...(own ? [marked({ ...own, state: session.prState, checks: session.prChecks, conflictsWith: session.prConflictsWith })] : []), ...others(session.copyPrs)]
}

/**
 * The pull requests of the session a part of its page is told of, each once, in the order of {@link sessionPrs}:
 * what the labels under its message box label, and the card there opens the rows of.
 */
export function partPrs({ pr, earlierPrs = [], copyPrs = [] }: Pick<UiChatPartProps, 'pr' | 'earlierPrs' | 'copyPrs'>) {
  return [...earlierPrs, ...(pr ? [pr] : []), ...copyPrs.filter(copy => copy.url !== pr?.url)]
}
