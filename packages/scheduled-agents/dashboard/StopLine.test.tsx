import { useState } from 'react'
import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ModuleHostContext, forgetRemembered, type ModuleHost, type UiActionResult, type UiProject } from '@openagt/ui/module'
import { StopLine } from './StopLine.js'
import { hostAnswering } from './fixtures.js'

const GEMSTACK = { id: 'p1', name: 'gemstack', remote: 'github.com/me/project' }
const OTHER = { id: 'p2', name: 'other' }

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

function show(host: ModuleHost, projects: UiProject[] = [GEMSTACK, OTHER]) {
  return render(
    <ModuleHostContext.Provider value={host}>
      <StopLine projects={projects} Bar={Bar} />
    </ModuleHostContext.Provider>,
  )
}

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

describe("the scheduler's stop line on the usage card", () => {
  test("the handle rests at the person's own line, read in the first project, and a move saves it there", async () => {
    const { host, call } = hostAnswering((_projectId, args) => (args[0] === 'spendOffset' ? { ok: true, output: 7 } : { ok: true, output: 12 }))
    show(host)
    expect(await screen.findByText('handle at 7')).toBeTruthy()
    expect(call).toHaveBeenCalledWith('p1', 'spendOffset', {})
    fireEvent.click(screen.getByRole('button', { name: 'move' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('p1', 'saveSpendOffset', { points: 12 }))
    expect(call.mock.calls.filter(([projectId]) => projectId === 'p2')).toEqual([])
  })

  test('a line that cannot be read leaves the card without a handle', async () => {
    const { host, call } = hostAnswering(() => ({ ok: false, error: 'not inside a git repository' }))
    show(host)
    await waitFor(() => expect(call).toHaveBeenCalled())
    expect(screen.getByText('no handle')).toBeTruthy()
  })

  test('a save that fails answers why, for the card to say', async () => {
    const { host } = hostAnswering((_projectId, args) => (args[0] === 'spendOffset' ? { ok: true, output: 7 } : { ok: false, error: 'a line is a number of percentage points' }))
    show(host)
    fireEvent.click(await screen.findByRole('button', { name: 'move' }))
    expect((await screen.findByRole('alert')).textContent).toBe('a line is a number of percentage points')
  })
})
