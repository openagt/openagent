import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { CleanupSettings } from './CleanupSettings.js'
import type { CleanupRead, Pressed } from './calls.js'

// The module's server part as a test answers it: what is saved on this computer, and what a press answers.
let read: CleanupRead
let answer: Pressed
const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
  if (name === 'state') return { ok: true, output: read }
  if (name === 'save' && answer.ok) read = { ...read, ...input }
  if (name === 'start' && answer.ok) read = { ...read, cleaning: true }
  return { ok: true, output: answer }
})
const sent = (name: string) => callComputer.mock.calls.filter(([called]) => called === name).map(([, input]) => input)
const render = () => renderWithHost(<CleanupSettings />, fakeHost('@openagt/cleanup', { callComputer }))
const months = () => screen.getByLabelText('Delete whole folders after') as HTMLInputElement

const MB = 1024 * 1024

beforeEach(() => {
  read = { rebuildable: true, whole: false, wholeMonths: 3, cleaning: false, cleanUps: [] }
  answer = { ok: true }
  callComputer.mockClear()
})
afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('Settings › Cleanup', () => {
  test('what can be rebuilt is on, whole folders are off, and the months they go after wait for that switch', async () => {
    render()
    const rebuildable = await screen.findByRole('switch', { name: 'What can be rebuilt' })
    const whole = screen.getByRole('switch', { name: 'Whole session folders' })
    expect([rebuildable, whole].map(one => one.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    expect([months().value, months().disabled]).toEqual(['3', true])
    expect(screen.getByText('None yet.')).toBeTruthy()
    fireEvent.click(whole)
    await waitFor(() => expect(sent('save')).toEqual([{ whole: true }]))
    await waitFor(() => expect(months().disabled).toBe(false))
  })

  test('the months are saved as the field is left, and only when they changed', async () => {
    read = { ...read, whole: true }
    render()
    await screen.findByLabelText('Delete whole folders after')
    fireEvent.change(months(), { target: { value: '3' } })
    fireEvent.blur(months())
    expect(sent('save')).toEqual([])
    fireEvent.change(months(), { target: { value: '6' } })
    fireEvent.blur(months())
    await waitFor(() => expect(sent('save')).toEqual([{ wholeMonths: 6 }]))
    await waitFor(() => expect(months().value).toBe('6'))
  })

  test('months that are refused are said, and the saved ones come back', async () => {
    read = { ...read, whole: true }
    render()
    await screen.findByLabelText('Delete whole folders after')
    answer = { ok: false, error: 'Say a whole number of months, from 1 to 120.' }
    fireEvent.change(months(), { target: { value: '0' } })
    fireEvent.blur(months())
    expect((await screen.findByRole('alert')).textContent).toBe('Say a whole number of months, from 1 to 120.')
    await waitFor(() => expect(months().value).toBe('3'))
  })

  test('Clean up now begins one and says so; with both switched off there is nothing to begin', async () => {
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up now' }))
    await waitFor(() => expect(sent('start')).toEqual([{}]))
    expect(await screen.findByText('Cleaning up now…')).toBeTruthy()
    cleanup()
    forgetRemembered()
    callComputer.mockClear()
    read = { ...read, cleaning: false, rebuildable: false }
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up now' }))
    expect(sent('start')).toEqual([])
  })

  test('each clean-up says how much it deleted; pressed, of which sessions, the largest first, with a link to each', async () => {
    const at = '2026-12-20T08:00:00.000Z'
    read = {
      ...read,
      looked: at,
      cleanUps: [
        {
          at,
          count: 3,
          bytes: 903 * MB,
          sessions: [
            { id: 'run-1', projectId: 'shop', name: 'Fix the login', what: 'rebuildable', bytes: 300 * MB },
            { id: 'run-2', name: 'Read the news', what: 'whole', bytes: 600 * MB },
            { id: 'run-3', what: 'rebuildable', bytes: 3 * MB },
          ],
          failed: [{ id: 'run-4', error: 'EACCES: not allowed' }],
        },
      ],
    }
    render()
    const list = await screen.findByRole('list', { name: 'Clean-ups' })
    const line = within(list).getByRole('button')
    expect(line.textContent).toMatch(/: deleted 903 MB from 3 sessions, could not clean 1 session$/)
    expect(screen.queryByText('Fix the login')).toBeNull()
    fireEvent.click(line)
    expect(within(list).getAllByRole('link').map(link => link.textContent)).toEqual(['Read the news', 'Fix the login'])
    expect(within(list).getByText('whole folder, 600 MB')).toBeTruthy()
    expect(within(list).getByText('run-3')).toBeTruthy()
    expect(within(list).getByText('run-4: EACCES: not allowed')).toBeTruthy()
    expect(screen.queryByText(/nothing to delete/)).toBeNull()
  })

  test('a look that found nothing says so', async () => {
    read = { ...read, looked: '2026-12-21T08:00:00.000Z' }
    render()
    expect(await screen.findByText(/: nothing to delete$/)).toBeTruthy()
  })

  test('a teammate who may not change it reads why, and nothing can be pressed', async () => {
    read = { ...read, whole: true, refused: 'Only @ann changes this.', cleanUps: [{ at: '2026-12-20T08:00:00.000Z', count: 1, bytes: 5 * MB }] }
    render()
    expect((await screen.findByRole('note')).textContent).toBe('Only @ann changes this.')
    fireEvent.click(screen.getByRole('switch', { name: 'Whole session folders' }))
    fireEvent.click(screen.getByRole('button', { name: 'Clean up now' }))
    expect([...sent('save'), ...sent('start')]).toEqual([])
    expect(months().disabled).toBe(true)
    expect(screen.getByText(/deleted 5 MB from 1 session$/)).toBeTruthy()
  })
})
