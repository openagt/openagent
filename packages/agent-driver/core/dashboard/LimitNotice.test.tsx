import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { LimitNotice } from './LimitNotice.js'

// The strip on a session its usage limit stopped: which limit, when it resets, and the press that
// has it go on from where it stopped, at the reset or at once on an account with room.

const calls = { limitStop: vi.fn(), goOn: vi.fn() }

function render(working = false) {
  const call = vi.fn(async (_projectId: string, name: string, input: object) => {
    if (name === 'limitStop') return { ok: true as const, output: await calls.limitStop(input) }
    if (name === 'goOn') return { ok: true as const, output: await calls.goOn(input) }
    return { ok: false as const, error: `no ${name}` }
  })
  return renderWithHost(<LimitNotice projectId="p" agentId="2026-12-03T02-38-28-716Z" working={working} ended={!working} saving={false} />, fakeHost('@openagt/agent-driver', { call }))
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
  expect(screen.getByText(/which has reset: it can go on from where it stopped/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() => expect(calls.goOn).toHaveBeenCalledWith({ agentId: '2026-12-03T02-38-28-716Z' }))
})

test('with another account with room, it goes on there at once', async () => {
  calls.limitStop.mockResolvedValue({ window: 'five_hour', resetsAt: Date.now() + 3 * 3_600_000, agent: 'Claude', roomOn: 'Work' })
  calls.goOn.mockResolvedValue({ ok: false, error: 'The session is on another computer.' })
  render()
  expect(await screen.findByText(/Work has room now/)).toBeTruthy()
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
