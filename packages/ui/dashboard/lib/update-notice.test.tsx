import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { heardBuild, resetBuildWatch } from './build-watch.js'

// An update of OpenAgent as the rail's gear says it (`update-notice.ts`): the dot while one is out, the
// badge while it starts again into it, the dot after until Settings › Updates is opened, kept per
// browser by the commit (or version) last seen.

const update = vi.hoisted(() => ({ onOpenAgentUpdate: vi.fn() }))
vi.mock('../rpc/update.js', () => update)
const onAttention = vi.hoisted(() => vi.fn(async () => ({ items: [] as unknown[], whole: true })))
vi.mock('../rpc/attention.js', () => ({ onAttention }))
const { forgetSeenUpdate, noticeMark, noticeWords, openAgentWords, updatesOut, useUpdateNoticeOf } = await import('./update-notice.js')
const { forgetRemembered } = await import('./use-async.js')
const { mountedOf } = await import('./use-modules.js')
const { INERT_HOST_SERVICES } = await import('./host-services.js')
const NO_MODULES = mountedOf({})
const useNotice = (down: boolean, modules = NO_MODULES) => useUpdateNoticeOf(down, modules, INERT_HOST_SERVICES)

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
  update.onOpenAgentUpdate.mockReset()
})

/** Let the next read go out and answer. */
const nextRead = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('the update notice', () => {
  test('what this browser sees first is no update; starting again into one is the badge, the commit after it the dot, until seen', async () => {
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'idle' } })
    const { result } = renderHook(() => useNotice(false))
    await waitFor(() => expect(update.onOpenAgentUpdate).toHaveBeenCalled())
    await nextRead(0)
    expect(result.current.updating).toBe(false)
    expect(result.current.updated).toBeUndefined()
    expect(noticeWords(result.current)).toBeUndefined()

    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'restarting', to: NEXT } })
    await nextRead(15_000)
    expect(result.current.updating).toBe(true)
    expect(noticeWords(result.current)).toBe('Updating OpenAgent')

    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: NEXT, state: { step: 'idle' } })
    await nextRead(2_000)
    expect(result.current.updating).toBe(false)
    expect(result.current.updated).toEqual({ from: COMMIT, to: NEXT })
    expect(noticeWords(result.current)).toBe('OpenAgent updated to fedcba9')

    act(() => result.current.see())
    expect(result.current.updated).toBeUndefined()
  })

  test('a build read, then OpenAgent answering no more, is it starting again into it: the badge', async () => {
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'building', to: NEXT, since: '2026-12-09T10:00:00Z' } })
    const { result, rerender } = renderHook(({ down }) => useNotice(down), { initialProps: { down: false } })
    await waitFor(() => expect(update.onOpenAgentUpdate).toHaveBeenCalled())
    await nextRead(0)
    expect(result.current.updating).toBe(false)
    rerender({ down: true })
    expect(result.current.updating).toBe(true)
  })

  test('an update out is the dot, said as what it follows says it, until it runs; a look that failed is none', async () => {
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, state: { step: 'available', to: NEXT, behind: 3, at: '2026-12-09T10:00:00Z' } })
    const { result } = renderHook(() => useNotice(false))
    await waitFor(() => expect(result.current.out).toBe('3 updates of OpenAgent on main'))
    expect(noticeMark(result.current)).toBe('updated')
    expect(noticeWords(result.current)).toBe('3 updates of OpenAgent on main')
    // A branch the owner picked (#2855) is named.
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', branch: 'agent-secure-mode', running: COMMIT, state: { step: 'available', to: NEXT, behind: 1, at: '2026-12-09T10:00:00Z' } })
    await nextRead(15_000)
    expect(result.current.out).toBe('1 update of OpenAgent on agent-secure-mode')
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'npm', running: '0.69.6', state: { step: 'available', to: '0.69.7', behind: 1, at: '2026-12-09T10:00:00Z' } })
    await nextRead(15_000)
    act(() => result.current.see())
    expect(noticeWords(result.current)).toBe('OpenAgent 0.69.7 is out')
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'npm', running: '0.69.6', state: { step: 'failed', error: 'Could not look at npm’s releases: npm answered 503', at: '2026-12-09T10:00:00Z' } })
    await nextRead(15_000)
    expect(result.current.out).toBeUndefined()
    expect(noticeMark(result.current)).toBeUndefined()
  })

  test('with nothing to update, the page that runs another build than OpenAgent serves is the dot', async () => {
    update.onOpenAgentUpdate.mockResolvedValue(null)
    heardBuild('aaaa1111')
    const { result } = renderHook(() => useNotice(false))
    await waitFor(() => expect(update.onOpenAgentUpdate).toHaveBeenCalled())
    expect(result.current.updated).toBeUndefined()
    act(() => heardBuild('bbbb2222'))
    expect(result.current.updated).toEqual({})
    expect(openAgentWords(result.current)).toBe('OpenAgent updated')
  })

  test("a module's update of what is on this computer is the gear's too: the notes about this computer that are an update, and no other", async () => {
    update.onOpenAgentUpdate.mockResolvedValue(null)
    const codex = { kind: 'note', scope: 'computer', id: 'update:codex', words: 'Codex 0.172.0 is out', update: {}, fix: { label: 'Settings › Updates', settings: 'updates' }, module: 'agent-driver' }
    const quiet = { kind: 'note', scope: 'computer', id: 'kept', words: 'Records kept here', module: 'store-filesystem' }
    const setup = { kind: 'setup', scope: 'computer', id: 'connect', words: 'Connect a coding agent', module: 'agent-driver' }
    onAttention.mockResolvedValue({ items: [codex, quiet, setup], whole: true })
    const { result } = renderHook(() => useNotice(false))
    await waitFor(() => expect(result.current.others).toHaveLength(1))
    expect(noticeMark(result.current)).toBe('updated')
    expect(noticeWords(result.current)).toBe('Codex 0.172.0 is out')
    onAttention.mockResolvedValue({ items: [{ ...codex, words: 'Updating Codex…', update: { updating: true } }], whole: true })
    await nextRead(15_000)
    expect(noticeMark(result.current)).toBe('updating')
  })

  test('the updates out are counted, OpenAgent one however many commits behind, and what runs is named; all is up to date once OpenAgent and every module say so (#2755)', async () => {
    const codex = { kind: 'note', scope: 'computer', id: 'update:codex', words: 'Codex 0.172.0 is out', update: {}, fix: { label: 'Settings › Updates', settings: 'updates' }, module: 'agent-driver' }
    const upToDate = vi.fn(async () => false)
    const modules = mountedOf({ views: { 'settings.section': [{ place: 'settings.section', in: 'updates', id: 'agents', title: 'Coding agents', upToDate, View: () => null, package: '@openagt/agent-driver', projects: [], computer: true }] } })
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, name: 'main~3', state: { step: 'available', to: NEXT, behind: 3, at: '2026-12-09T10:00:00Z' } })
    onAttention.mockResolvedValue({ items: [codex], whole: true })
    const { result, rerender } = renderHook(({ loaded }) => useNotice(false, { ...modules, loaded }), { initialProps: { loaded: true } })
    await waitFor(() => expect(updatesOut(result.current)).toBe(2))
    expect(result.current.version).toBe('0123456 (main~3)')
    expect(result.current.upToDate).toBeUndefined()

    // Being made ready, it is still out.
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: COMMIT, name: 'main~3', state: { step: 'building', to: NEXT, since: '2026-12-09T10:00:00Z' } })
    await nextRead(15_000)
    expect(updatesOut(result.current)).toBe(2)

    // OpenAgent at its newest and no note: not up to date while the module does not say so.
    update.onOpenAgentUpdate.mockResolvedValue({ from: 'checkout', running: NEXT, state: { step: 'current', at: '2026-12-09T10:00:00Z' } })
    onAttention.mockResolvedValue({ items: [], whole: true })
    await nextRead(15_000)
    expect(updatesOut(result.current)).toBe(0)
    expect(result.current.version).toBe('fedcba9')
    expect(result.current.upToDate).toBeUndefined()

    upToDate.mockResolvedValue(true)
    await nextRead(10 * 60_000)
    expect(result.current.upToDate).toBe(true)
    // Nor before the modules are loaded, when none is known to have a part.
    rerender({ loaded: false })
    expect(result.current.upToDate).toBeUndefined()
  })
})
