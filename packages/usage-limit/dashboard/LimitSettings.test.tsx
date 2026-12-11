import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { LimitSettings } from './LimitSettings.js'
import { typedLine } from './line.js'

/** Settings › Usage limit, its server part reading the line as `line` (`read` saying otherwise) and answering each save by `saved`. */
function show(line = 7, saved: (points: unknown) => ModuleCallResult = points => ({ ok: true, output: points }), read: () => ModuleCallResult = () => ({ ok: true, output: line })) {
  const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => (name === 'saveLine' ? saved((input as { points: unknown }).points) : read()))
  renderWithHost(<LimitSettings />, fakeHost('@openagt/usage-limit', { callComputer }))
  return callComputer
}

/** The points each save asked for, in order. */
function saves(call: ReturnType<typeof show>): unknown[] {
  return call.mock.calls.filter(([name]) => name === 'saveLine').map(([, input]) => (input as { points: unknown }).points)
}

afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('Settings › Usage limit', () => {
  test('while the line is read, the section says so', () => {
    const call = show()
    call.mockImplementation(() => new Promise<ModuleCallResult>(() => {}))
    expect(screen.getByText('Loading…')).toBeTruthy()
    expect(screen.queryByLabelText('Line')).toBeNull()
  })

  test("the section holds this computer's line, read in no project, and says it is experimental", async () => {
    const call = show()
    expect(((await screen.findByLabelText('Line')) as HTMLInputElement).value).toBe('7')
    expect(call).toHaveBeenCalledWith('line', {})
    expect(screen.getByText(/^Experimental\. Where the runs automations start by themselves stop, on every account of this computer/)).toBeTruthy()
    expect(screen.getByText(/The handle on the Usage card moves the same number/)).toBeTruthy()
  })

  test('a line in tenths is a valid number of the field, and the arrows step it by a tenth', async () => {
    show(7.1)
    const line = (await screen.findByLabelText('Line')) as HTMLInputElement
    expect(line.validity.valid).toBe(true)
    line.stepUp()
    expect(line.value).toBe('7.2')
  })

  test('a typed line is saved once it rests, held to the reach of the handle', async () => {
    const call = show(7.1428)
    const line = (await screen.findByLabelText('Line')) as HTMLInputElement
    expect(line.value).toBe('7.1')
    // A minus sign alone is no number yet: it stays in the field and saves nothing.
    fireEvent.change(line, { target: { value: '-' } })
    fireEvent.change(line, { target: { value: '-2' } })
    fireEvent.change(line, { target: { value: '-200' } })
    fireEvent.blur(line)
    expect(line.value).toBe('-50')
    // Typing is several changes: only the resting value is saved.
    await waitFor(() => expect(saves(call)).toEqual([-50]))
  })

  test('a line that was saved says so, until it is changed again', async () => {
    show()
    const line = (await screen.findByLabelText('Line')) as HTMLInputElement
    fireEvent.change(line, { target: { value: '20' } })
    expect((await screen.findByRole('status')).textContent).toBe('Saved.')
    fireEvent.change(line, { target: { value: '21' } })
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('a save that was refused says why, and the number shown is the saved one again', async () => {
    show(7, () => ({ ok: false, error: 'a line is a number of percentage points' }))
    const line = (await screen.findByLabelText('Line')) as HTMLInputElement
    fireEvent.change(line, { target: { value: '20' } })
    fireEvent.blur(line)
    expect((await screen.findByRole('alert')).textContent).toBe('The line was not saved: a line is a number of percentage points')
    expect(line.value).toBe('7')
  })

  test('a save that could not even be asked says why, and the next one still saves', async () => {
    let down = true
    const call = show(7, points => {
      if (down) throw new Error('Failed to fetch')
      return { ok: true, output: points }
    })
    const line = (await screen.findByLabelText('Line')) as HTMLInputElement
    fireEvent.change(line, { target: { value: '20' } })
    expect((await screen.findByRole('alert', undefined, { timeout: 3000 })).textContent).toBe('The line was not saved: Failed to fetch')
    down = false
    fireEvent.change(line, { target: { value: '21' } })
    await waitFor(() => expect(saves(call)).toEqual([20, 21]), { timeout: 3000 })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  test('a line that cannot be read says so, with no number to show', async () => {
    show(7, undefined, () => ({ ok: false, error: 'not a number' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The line could not be read.')
    expect(screen.queryByLabelText('Line')).toBeNull()
  })

  test('a typed line is a whole number held to the reach of the handle; no number yet is none', () => {
    expect(typedLine('7.4')).toBe(7)
    expect(typedLine('80')).toBe(50)
    expect(typedLine('-')).toBeUndefined()
    expect(typedLine('')).toBeUndefined()
  })
})
