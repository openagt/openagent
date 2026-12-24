import type { ComponentType } from 'react'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import type { PullRequestCheck } from '@openagt/hooks'
import type { AgentMeta } from '../../src/index.js'
import type { UiChatPartProps } from '../module/index.js'

/** How a run's pull request stands, as the git host last said. */
export type PrState = NonNullable<AgentMeta['prState']>

/**
 * A run's pull request, one glyph per state in the git host's own colours, wherever the run's
 * request is marked (its row in the sidebar, the labels under its message box), so a list of runs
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

/** One of a run's pull requests, and how it stands when the git host said, with its checks and its conflict while it is open; no state for one not read. */
export interface RunPr {
  number: number
  url: string
  /** The copy of another repository it is of, by the copy's name; none for the run's own project's. */
  repo?: string | undefined
  state?: PrState | undefined
  checks?: PullRequestCheck[] | undefined
  conflictsWith?: string | undefined
}

/**
 * A run's pull requests, the earlier ones first and each once: the ones it opened before, the one
 * its record names now, then its copies' of other repositories, each with how it stands as the
 * list of runs marks it. Every mark of a run's requests reads them here (its row in the sidebar,
 * the labels under its message box), so a merge turns them all at once.
 */
export function runPrs(agent: Pick<AgentMeta, 'pr' | 'prState' | 'prChecks' | 'prConflictsWith' | 'earlierPrs' | 'copyPrs'>): RunPr[] {
  const own = agent.pr
  const marked = ({ number, url, repo, state, checks, conflictsWith }: RunPr): RunPr => ({ number, url, ...(repo !== undefined ? { repo } : {}), ...(state ? { state } : {}), ...(checks ? { checks } : {}), ...(conflictsWith ? { conflictsWith } : {}) })
  const others = (prs: readonly RunPr[] | undefined): RunPr[] => (prs ?? []).filter(pr => pr.url !== own?.url).map(marked)
  return [...others(agent.earlierPrs), ...(own ? [marked({ ...own, state: agent.prState, checks: agent.prChecks, conflictsWith: agent.prConflictsWith })] : []), ...others(agent.copyPrs)]
}

/**
 * The pull requests of the run a part of its page is told of, each once, in the order of {@link runPrs}:
 * what the labels under its message box label, and the card there opens the rows of.
 */
export function partPrs({ pr, earlierPrs = [], copyPrs = [] }: Pick<UiChatPartProps, 'pr' | 'earlierPrs' | 'copyPrs'>) {
  return [...earlierPrs, ...(pr ? [pr] : []), ...copyPrs.filter(copy => copy.url !== pr?.url)]
}

/**
 * The session's current pull request in its project: the newest it opened, of the one its record
 * names and the ones it opened before, with how it stands. Its record names the request of the
 * branch it is on, and one opened later from another branch is among the others: the header said
 * "Merged" by the first, merged, while the one it opened after was still open.
 */
export function currentPr(agent: Pick<AgentMeta, 'pr' | 'prState' | 'earlierPrs'>): RunPr | undefined {
  const own = agent.pr && { number: agent.pr.number, url: agent.pr.url, ...(agent.prState ? { state: agent.prState } : {}) }
  return [...(agent.earlierPrs ?? []), ...(own ? [own] : [])].reduce<RunPr | undefined>((newest, pr) => (newest === undefined || pr.number > newest.number ? { number: pr.number, url: pr.url, ...(pr.state ? { state: pr.state } : {}) } : newest), undefined)
}
