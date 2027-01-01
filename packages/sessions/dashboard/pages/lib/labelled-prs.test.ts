import { describe, expect, test } from 'vitest'
import type { SessionPr } from '@openagt/sessions/parts'
import { labelledPrs } from './labelled-prs.js'

// Which of a session's pull requests are labelled under its message box (#3368: 33 of them took four lines).

const pr = (number: number, state?: SessionPr['state'], more: Partial<SessionPr> = {}): SessionPr => ({ number, url: `https://x/pull/${number}`, state, ...more })
const labelled = (prs: SessionPr[]) => {
  const { shown, more } = labelledPrs(prs)
  return [shown.map(one => one.number), more]
}
const failed = { checks: [{ name: 'test', state: 'failed' as const }] }

describe('the pull requests labelled under the message box', () => {
  test('three or fewer: all, in their order, whatever their state', () => {
    expect(labelled([pr(1, 'merged'), pr(2), pr(3, 'open')])).toEqual([[1, 2, 3], 0])
  })

  test('of more, only the open ones and the drafts; none once all are merged, closed or not read yet', () => {
    expect(labelled([pr(1, 'merged'), pr(2, 'draft'), pr(3, 'closed'), pr(4, 'open')])).toEqual([[2, 4], 0])
    expect(labelled([pr(1, 'merged'), pr(2, 'closed'), pr(3), pr(4, 'merged')])).toEqual([[], 0])
  })

  test('of many open ones, three: the ones that failed or conflict, then the newest; the others are counted', () => {
    expect(labelled([pr(1, 'open'), pr(2, 'open', failed), pr(3, 'open'), pr(4, 'open'), pr(5, 'open'), pr(6, 'open')])).toEqual([[2, 5, 6], 3])
    expect(labelled([pr(1, 'open', { conflictsWith: 'main' }), pr(2, 'open', failed), pr(3, 'open', failed), pr(4, 'open', failed), pr(5, 'open')])).toEqual([[2, 3, 4], 2])
  })
})
