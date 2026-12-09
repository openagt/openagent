import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { heardBuild, resetBuildWatch } from './build-watch.js'

// An update of OpenAgent as the rail's gear says it (`update-notice.ts`): the badge while it starts again
// into it, the dot after until Settings › Updates is opened, kept per browser by the commit last seen.

const update = vi.hoisted(() => ({ onCheckoutUpdate: vi.fn() }))
vi.mock('../rpc/update.js', () => update)
const onAttention = vi.hoisted(() => vi.fn(async () => ({ items: [] as unknown[], whole: true })))
vi.mock('../rpc/attention.js', () => ({ onAttention }))
const { forgetSeenUpdate, noticeMark, noticeWords, openAgentWords, useUpdateNoticeOf } = await import('./update-notice.js')
const { forgetRemembered } = await import('./use-async.js')

const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const NEXT = 'fedcba9876543210fedcba9876543210fedcba98'

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  forgetSeenUpdate()
  forgetRemembered()
  resetBuildWatch()
  onAttention.mockReset()
  onAttention.mockResolvedValue({ items: [], whole: true })
  update.onCheckoutUpdate.mockReset()
})

/** Let the next read go out and answer. */
const nextRead = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('the update notice', () => {
  test('what this browser sees first is no update; starting again into one is the badge, the commit after it the dot, until seen', async () => {
    update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'idle' } })
    const { result } = renderHook(() => useUpdateNoticeOf(false))
    await waitFor(() => expect(update.onCheckoutUpdate).toHaveBeenCalled())
    await nextRead(0)
    expect(result.current.updating).toBe(false)
    expect(result.current.updated).toBeUndefined()
    expect(noticeWords(result.current)).toBeUndefined()

    update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'restarting', commit: NEXT } })
    await nextRead(15_000)
    expect(result.current.updating).toBe(true)
    expect(noticeWords(result.current)).toBe('Updating OpenAgent')

    update.onCheckoutUpdate.mockResolvedValue({ commit: NEXT, state: { step: 'idle' } })
    await nextRead(2_000)
    expect(result.current.updating).toBe(false)
    expect(result.current.updated).toEqual({ from: COMMIT, to: NEXT })
    expect(noticeWords(result.current)).toBe('OpenAgent updated to fedcba9')

    act(() => result.current.see())
    expect(result.current.updated).toBeUndefined()
  })

  test('a build read, then OpenAgent answering no more, is it starting again into it: the badge', async () => {
    update.onCheckoutUpdate.mockResolvedValue({ commit: COMMIT, state: { step: 'building', commit: NEXT, since: '2026-12-09T10:00:00Z' } })
    const { result, rerender } = renderHook(({ down }) => useUpdateNoticeOf(down), { initialProps: { down: false } })
    await waitFor(() => expect(update.onCheckoutUpdate).toHaveBeenCalled())
    await nextRead(0)
    expect(result.current.updating).toBe(false)
    rerender({ down: true })
    expect(result.current.updating).toBe(true)
  })

  test('an install from npm: the page that runs another build than OpenAgent serves is the dot', async () => {
    update.onCheckoutUpdate.mockResolvedValue(null)
    heardBuild('aaaa1111')
    const { result } = renderHook(() => useUpdateNoticeOf(false))
    await waitFor(() => expect(update.onCheckoutUpdate).toHaveBeenCalled())
    expect(result.current.updated).toBeUndefined()
    act(() => heardBuild('bbbb2222'))
    expect(result.current.updated).toEqual({})
    expect(openAgentWords(result.current)).toBe('OpenAgent updated')
  })

  test("a module's update of what is on this computer is the gear's too: the notes about this computer that are an update, and no other", async () => {
    update.onCheckoutUpdate.mockResolvedValue(null)
    const codex = { kind: 'note', scope: 'computer', id: 'update:codex', words: 'Codex 0.172.0 is out', update: {}, fix: { label: 'Settings › Coding agent', settings: 'agent' }, module: 'agent-driver' }
    const quiet = { kind: 'note', scope: 'computer', id: 'kept', words: 'Records kept here', module: 'store-filesystem' }
    const setup = { kind: 'setup', scope: 'computer', id: 'connect', words: 'Connect a coding agent', module: 'agent-driver' }
    onAttention.mockResolvedValue({ items: [codex, quiet, setup], whole: true })
    const { result } = renderHook(() => useUpdateNoticeOf(false))
    await waitFor(() => expect(result.current.others).toHaveLength(1))
    expect(noticeMark(result.current)).toBe('updated')
    expect(noticeWords(result.current)).toBe('Codex 0.172.0 is out')
    onAttention.mockResolvedValue({ items: [{ ...codex, words: 'Updating Codex…', update: { updating: true } }], whole: true })
    await nextRead(15_000)
    expect(noticeMark(result.current)).toBe('updating')
  })
})
