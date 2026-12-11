import { useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ModuleHostContext, forgetRemembered, type ModuleCallResult, type UiActionResult } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import { StopLine } from './StopLine.js'

/** The usage bar, stood in: where its handle rests, the handle as a button that moves it to 12, and what the save answered. */
function Bar({ offset, onChangeOffset }: { offset?: number; onChangeOffset?: (points: number) => Promise<UiActionResult> }) {
  const [answer, setAnswer] = useState<UiActionResult | undefined>()
  return (
    <p>
      {offset === undefined ? 'no handle' : `handle at ${offset}`}
      {onChangeOffset && <button onClick={() => void onChangeOffset(12).then(setAnswer)}>move</button>}
      {answer && !answer.ok && <span role="alert">{answer.error}</span>}
    </p>
  )
}

/** The line drawn, with the server part answering as `answer` says. */
function show(answer: (name: string, input: object) => ModuleCallResult) {
  const callComputer = vi.fn(async (name: string, input: object) => answer(name, input))
  render(
    <ModuleHostContext.Provider value={fakeHost('@openagt/usage-limit', { callComputer })}>
      <StopLine projects={[{ id: 'p1', name: 'gemstack' }]} Bar={Bar} />
    </ModuleHostContext.Provider>,
  )
  return callComputer
}

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

describe('the stop line on the usage card', () => {
  test("the handle rests at this computer's line, and a move saves it, in no project", async () => {
    const call = show(name => (name === 'line' ? { ok: true, output: 7 } : { ok: true, output: 12 }))
    expect(await screen.findByText('handle at 7')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'move' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('saveLine', { points: 12 }))
  })

  test('a line that cannot be read leaves the card without a handle', async () => {
    const call = show(() => ({ ok: false, error: 'OpenAgent is down' }))
    await waitFor(() => expect(call).toHaveBeenCalled())
    expect(screen.getByText('no handle')).toBeTruthy()
  })

  test('a save that fails answers why, for the card to say', async () => {
    show(name => (name === 'line' ? { ok: true, output: 7 } : { ok: false, error: 'a line is a number of percentage points' }))
    fireEvent.click(await screen.findByRole('button', { name: 'move' }))
    expect((await screen.findByRole('alert')).textContent).toBe('a line is a number of percentage points')
  })
})
