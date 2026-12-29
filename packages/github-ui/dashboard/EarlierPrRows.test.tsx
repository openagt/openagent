import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import type { UiChatPartProps } from '@openagt/sessions-ui/parts'
import { fakeHost, mountedOf, renderWithHost, type MountedAction } from '@openagt/ui/module/testing'
import { EarlierPrRows } from './EarlierPrRows.js'

// The rows of the requests of the project a session opened before its last, in the panel of its
// work above its message box (`chat.part` at `work`): one each, oldest first, each with its own mark, its own
// count and, while it is open, its own step, asked for that request by its number (`chat.handoff`).
// Session 2026-12-06T02-39-14-231Z drew #2518 and #2521 as one row, "openagent #2518 #2521 +449 −68",
// with the mark, the count and the step all #2521's.

/** Which `on` each press was asked for: a step offered for an earlier request's row names it. */
const asked: { pr?: number; repo?: string }[] = []
const merge: MountedAction<'chat.handoff'> = {
  place: 'chat.handoff',
  id: 'merge-pr',
  label: 'Merge PR',
  offer: async (_host, on) => {
    asked.push(on)
    return on.pr !== undefined ? { rank: 20 } : undefined
  },
  package: '@openagt/github-ui',
  module: 'github',
  projects: ['p1'],
}
const modules = mountedOf({ actions: { 'chat.handoff': [merge] } })
const host = fakeHost('@openagt/github-ui')

afterEach(() => {
  cleanup()
  forgetRemembered()
  asked.length = 0
})

const url = (number: number) => `https://github.com/o/openagent/pull/${number}`
const draw = (earlierPrs: UiChatPartProps['earlierPrs'], ended = true) =>
  renderWithHost(<EarlierPrRows projectId="p1" agentId="2026-12-06T02-39-14-231Z" working={!ended} ended={ended} saving={false} projectName="openagent" earlierPrs={earlierPrs!} />, host, modules)
const rows = () => screen.getAllByRole('group', { name: /: its work$/ })

describe("a session's earlier pull requests", () => {
  test('two open: a row each, oldest first, each with its own mark, count and Merge PR, asked for that request alone', async () => {
    draw([
      { number: 2515, url: url(2515), state: 'open', branch: 'agent-first-task', diff: { additions: 12, deletions: 3 } },
      { number: 2516, url: url(2516), state: 'draft', branch: 'agent-second-task', diff: { additions: 40, deletions: 0 } },
    ])
    expect(rows().map(row => row.getAttribute('aria-label'))).toEqual(['openagent #2515: its work', 'openagent #2516: its work'])
    const [first, second] = rows()
    expect(within(first!).getByRole('link', { name: 'openagent #2515' }).getAttribute('href')).toBe(url(2515))
    expect(within(first!).getByText('12 lines added, 3 removed')).toBeTruthy()
    expect(first!.querySelector('svg')!.getAttribute('class')).toContain('text-success')
    expect(within(second!).getByText('40 lines added')).toBeTruthy()
    // A draft's mark is grey, as a single request's is.
    expect(second!.querySelector('svg')!.getAttribute('class')).toContain('text-muted-foreground')
    // Each has its steps in its chevron's menu, named by the next one.
    await waitFor(() => expect(within(first!).getByRole('button', { name: 'Next steps: Merge PR' })).toBeTruthy())
    expect(within(second!).getByRole('button', { name: 'Next steps: Merge PR' })).toBeTruthy()
    expect(asked.map(on => on.pr).sort()).toEqual([2515, 2516])
  })

  test('one merged and one open: the merged one says its number, its purple mark and its count, and offers nothing', async () => {
    draw([
      { number: 2518, url: url(2518), state: 'merged', diff: { additions: 329, deletions: 59 } },
      { number: 2519, url: url(2519), state: 'open', diff: { additions: 7, deletions: 1 } },
    ])
    const [merged, open] = rows()
    await waitFor(() => expect(within(open!).getByRole('button', { name: 'Next steps: Merge PR' })).toBeTruthy())
    expect(merged!.querySelector('svg')!.getAttribute('class')).toContain('text-merged')
    expect(within(merged!).getByText('329 lines added, 59 removed')).toBeTruthy()
    expect(within(merged!).queryByRole('button', { name: /Merge PR/ })).toBeNull()
    expect(asked.map(on => on.pr)).toEqual([2519])
  })

  test('while the agent works, and for a request GitHub has not said yet, no step: a count not said is not guessed', async () => {
    draw([{ number: 2520, url: url(2520), state: 'open' }], false)
    expect(rows()).toHaveLength(1)
    expect(within(rows()[0]!).queryByText(/lines? added/)).toBeNull()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(asked).toEqual([])
  })
})
