import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { SessionMeta } from '../../src/rows/row.js'

const session = vi.hoisted(() => vi.fn(async (_projectId: string, _of: { sessionId: string }): Promise<unknown> => null))
const log = vi.hoisted(() => vi.fn(async (_projectId: string, _of: { sessionId: string }): Promise<unknown> => []))
vi.mock('./server.js', () => ({ projectSessions: { log, session }, sessionsServer: { naming: async () => true } }))
const { readSessionAhead, useSession } = await import('./use-session.js')
const { forgetRemembered } = await import('@openagt/ui/module')

const meta = (over: Partial<SessionMeta> = {}) => ({ id: 'r1', status: 'done', startedAt: '2026-01-01T00:00:00Z', title: 'Cart page', branch: 'agent-cart', ...over }) as SessionMeta
const settle = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  forgetRemembered()
  session.mockReset().mockResolvedValue(null)
  log.mockClear()
})

test('the session of the page, by its id in its project; another one\'s is never shown for it; no session on the page reads none', async () => {
  session.mockImplementation(async (_, { sessionId }) => (sessionId === 'r1' ? meta() : new Promise(() => {})))
  const { result, rerender } = renderHook(({ id }: { id: string | null }) => useSession('p1', id), { initialProps: { id: null as string | null } })
  await settle()
  expect([result.current.session, session.mock.calls]).toEqual([null, []])
  rerender({ id: 'r1' })
  await settle()
  expect([result.current.session?.title, result.current.state, session.mock.calls[0]]).toEqual(['Cart page', 'fresh', ['p1', { sessionId: 'r1' }]])
  rerender({ id: 'r2' })
  await settle()
  expect([result.current.session, result.current.state]).toEqual([null, 'unknown'])
})

test('one that is not there is said once a read answered: no session, freshly read', async () => {
  const { result } = renderHook(() => useSession('p1', 'gone'))
  expect(result.current.state).toBe('unknown')
  await settle()
  expect([result.current.session, result.current.state]).toEqual([null, 'fresh'])
})

test('read before its page opens, it is there in the page\'s first frame; an ended one\'s log is read with it, a working one\'s is not', async () => {
  session.mockResolvedValue(meta())
  readSessionAhead('p1', 'r1', true)
  readSessionAhead('p1', 'r5', false)
  await settle()
  expect(log.mock.calls.map(call => call[1].sessionId)).toEqual(['r1'])
  const { result } = renderHook(() => useSession('p1', 'r1'))
  expect(result.current.session?.title).toBe('Cart page')
})

test('one just started is read often until it has its branch and its name, then at the page\'s own pace', async () => {
  session.mockResolvedValue(null)
  renderHook(() => useSession('p1', 'r1', true))
  await settle()
  const reads = async (ms: number) => {
    const before = session.mock.calls.length
    await settle(ms)
    return session.mock.calls.length - before
  }
  expect(await reads(2000)).toBeGreaterThanOrEqual(4)
  session.mockResolvedValue(meta({ status: 'running' }))
  await settle(1000)
  expect(await reads(4000)).toBeLessThanOrEqual(2)
})
