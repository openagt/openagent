import type { PullRequestCheck } from '@openagt/sessions'
import { prStateOf } from '@openagt/sessions/parts'

// How a session's page shows its pull requests once it has many (#3368).

/** The most pull requests a session shows each of, everywhere: with more, it has many. */
const FEW_PRS = 3

/** Whether a session has too many pull requests to show each: its Changes then fold the merged and closed ones, and its message box labels only open ones (his pick, #3368). */
export function hasManyPrs(prs: readonly unknown[]): boolean {
  return prs.length > FEW_PRS
}

/** As much of a pull request as says whether it gets a label under the message box. */
type LabelledPr = { number: number; state?: string | undefined; checks?: readonly PullRequestCheck[] | undefined; conflictsWith?: string | undefined }

/** Whether a pull request cannot merge as it is: a check failed, or it conflicts. */
const needsFix = (pr: LabelledPr): boolean => pr.conflictsWith !== undefined || pr.checks?.some(check => check.state === 'failed') === true

/**
 * The pull requests of a session labelled under its message box, and how many more are open (`more`): all
 * of a few, in their order; of many, only open ones, three at most: the ones that need a fix, then
 * the newest. One whose state is not read is not known to be open.
 */
export function labelledPrs<P extends LabelledPr>(prs: readonly P[]): { shown: readonly P[]; more: number } {
  if (!hasManyPrs(prs)) return { shown: prs, more: 0 }
  const open = prs.filter(pr => {
    const state = pr.state === undefined ? undefined : prStateOf(pr.state)
    return state === 'open' || state === 'draft'
  })
  const fixFirst = (a: P, b: P) => Number(needsFix(b)) - Number(needsFix(a))
  const picked = [...open].reverse().sort(fixFirst).slice(0, FEW_PRS)
  return { shown: open.filter(pr => picked.includes(pr)).sort(fixFirst), more: open.length - picked.length }
}
