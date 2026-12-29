import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import type { UiChatPartProps } from '@openagt/sessions-ui/parts'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { RunPrs } from './RunPrLabels.js'

// The labels above a session's message box read how its requests stand from the run the shell
// gives them, as its row in the sidebar, its title bar and its Changes rows do: a merge pressed on
// the page turned those three purple while the label kept "open" until its own read of GitHub
// came back, up to fifteen seconds later.

const OPEN_AT_GITHUB = [{ number: 2479, url: 'https://github.com/o/r/pull/2479', state: 'open' }]
const call = vi.fn(async (_projectId: string, name: string): Promise<ModuleCallResult> => (name === 'runPrs' ? { ok: true, output: OPEN_AT_GITHUB } : { ok: false, error: `no ${name} here` }))
const host = fakeHost('@openagt/github-ui', { call })

afterEach(() => {
  cleanup()
  forgetRemembered()
  call.mockClear()
})

const props = (earlier: NonNullable<UiChatPartProps['earlierPrs']>[number], pr: NonNullable<UiChatPartProps['pr']>): UiChatPartProps => ({ projectId: 'p1', agentId: '2026-12-03T17-05-46-182Z', working: false, ended: true, saving: false, earlierPrs: [earlier], pr })

const labels = () => screen.getAllByRole('link').map(link => link.getAttribute('aria-label'))

describe("the run's pull request labels", () => {
  test('stand as the run the shell gives them says, from the first frame and as it changes, whatever the last read of GitHub answered', async () => {
    const merged = { number: 2478, url: 'https://github.com/o/r/pull/2478', state: 'merged' as const }
    const { rerender } = renderWithHost(<RunPrs {...props(merged, { number: 2479, url: 'https://github.com/o/r/pull/2479', state: 'open' })} />, host)
    expect(labels()).toEqual(['PR #2478 merged, on GitHub', 'PR #2479 open, on GitHub'])
    await waitFor(() => expect(call).toHaveBeenCalledWith('p1', 'runPrs', { agentId: '2026-12-03T17-05-46-182Z' }))
    // Merge PR pressed: the list of runs marks #2479 merged, and the label turns with it.
    rerender(<RunPrs {...props(merged, { number: 2479, url: 'https://github.com/o/r/pull/2479', state: 'merged' })} />)
    expect(labels()).toEqual(['PR #2478 merged, on GitHub', 'PR #2479 merged, on GitHub'])
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(labels()).toEqual(['PR #2478 merged, on GitHub', 'PR #2479 merged, on GitHub'])
  })
})
