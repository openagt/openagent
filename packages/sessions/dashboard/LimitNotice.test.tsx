import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render as rendered, screen, waitFor } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { LimitNotice } from './LimitNotice.js'

// The strip on a session its usage limit stopped: which limit, when it resets, and the press that
// has it go on from where it stopped, at the reset or at once on an account with room.

const calls = vi.hoisted(() => ({ limitStop: vi.fn(), goOn: vi.fn() }))
vi.mock('./parts/server.js', () => ({
  projectSessions: { limitStop: (_projectId: string, input: object) => calls.limitStop(input), goOn: (_projectId: string, input: object) => calls.goOn(input) },
}))

function render(working = false) {
  return rendered(<LimitNotice projectId="p" sessionId="2026-12-03T02-38-28-716Z" ended={!working} />)
}

afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.useRealTimers()
  for (const fn of Object.values(calls)) fn.mockReset()
})

test('before the reset it says the limit and when it resets, and offers no press; at the reset, Continue goes on', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: Date.parse('2026-12-03T03:12:00.000Z') })
  const resetsAt = Date.parse('2026-12-03T06:00:00.000Z')
  calls.limitStop.mockResolvedValue({ window: 'five_hour', resetsAt, agent: 'Claude' })
  calls.goOn.mockResolvedValue({ ok: true })
  render()
  expect(await screen.findByText(/Stopped at Claude's five-hour usage limit\. It resets .*, in 2 h 48 min/)).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  await act(async () => {
    vi.setSystemTime(resetsAt + 1_000)
    await vi.advanceTimersByTimeAsync(20_000)
  })
  expect(screen.getByText(/The limit has reset, so you can continue the session/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() => expect(calls.goOn).toHaveBeenCalledWith({ sessionId: '2026-12-03T02-38-28-716Z' }))
})

test('with another account with room, it goes on there at once', async () => {
  calls.limitStop.mockResolvedValue({ window: 'five_hour', resetsAt: Date.now() + 3 * 3_600_000, agent: 'Claude', roomOn: 'Work' })
  calls.goOn.mockResolvedValue({ ok: false, error: 'The session is on another computer.' })
  render()
  expect(await screen.findByText(/Work has usage left, so you can continue now/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Continue on Work' }))
  expect(await screen.findByText('The session is on another computer.')).toBeTruthy()
})

test('a session at work, or not stopped by a limit, shows nothing', async () => {
  calls.limitStop.mockResolvedValue(null)
  const { container } = render()
  await waitFor(() => expect(calls.limitStop).toHaveBeenCalled())
  expect(container.textContent).toBe('')
  cleanup()
  calls.limitStop.mockClear()
  render(true)
  expect(calls.limitStop).not.toHaveBeenCalled()
})
