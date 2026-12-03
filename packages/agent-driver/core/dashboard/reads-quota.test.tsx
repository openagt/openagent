import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import type { QuotaView } from '../src/server.js'

const { useQuota } = await import('./reads.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.useRealTimers()
})

const WEEK: QuotaView = { windows: [{ kind: 'week', label: 'Current week (all models)', percentUsed: 17 }], readAt: 1 }

// The Overview's Usage card reads the account's week: OpenAgent just restarted has read nothing yet,
// and says so; the card keeps the last reading meanwhile, never "no subscription usage to report".
describe('the usage the card shows', () => {
  test('an answer that has read nothing yet leaves the last reading on the card, until one is read', async () => {
    vi.useFakeTimers()
    const answers: QuotaView[] = [WEEK, { windows: [], reading: true }, { ...WEEK, readAt: 2 }]
    const callComputer = vi.fn(async (): Promise<ModuleCallResult> => ({ ok: true, output: answers.shift() }))
    const host = fakeHost('@openagt/agent-driver', { callComputer })
    const { result } = renderHook(() => useQuota(host))
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    expect(result.current).toEqual(WEEK)
    // OpenAgent restarted: nothing read yet.
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)))
    expect(callComputer).toHaveBeenCalledTimes(2)
    expect(result.current).toEqual(WEEK)
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)))
    expect(result.current).toEqual({ ...WEEK, readAt: 2 })
  })
})
