import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { AgentMeta } from '@openagt/ui/module'

const onRun = vi.hoisted(() => vi.fn(async (_projectId: string, _agentId: string): Promise<unknown> => null))
const onAgent = vi.hoisted(() => vi.fn(async (_projectId: string, _agentId: string): Promise<unknown> => []))
vi.mock('../../../ui/dashboard/rpc/reads.js', async original => ({ ...(await original<object>()), onRun, onAgent }))
vi.mock('../../../ui/dashboard/rpc/agents.js', async original => ({ ...(await original<object>()), onNamesRuns: async () => true }))
const { readSessionAhead, useRun } = await import('./use-run.js')
const { forgetRemembered } = await import('@openagt/ui/module')

const run = (over: Partial<AgentMeta> = {}) => ({ id: 'r1', status: 'done', startedAt: '2026-01-01T00:00:00Z', title: 'Cart page', branch: 'agent-cart', ...over }) as AgentMeta
const settle = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  forgetRemembered()
  onRun.mockReset().mockResolvedValue(null)
  onAgent.mockClear()
})

test('the session of the page, by its id in its project; another one\'s is never shown for it; no session on the page reads none', async () => {
  onRun.mockImplementation(async (_, id) => (id === 'r1' ? run() : new Promise(() => {})))
  const { result, rerender } = renderHook(({ id }: { id: string | null }) => useRun('p1', id), { initialProps: { id: null as string | null } })
  await settle()
  expect([result.current.run, onRun.mock.calls]).toEqual([null, []])
  rerender({ id: 'r1' })
  await settle()
  expect([result.current.run?.title, result.current.state, onRun.mock.calls[0]]).toEqual(['Cart page', 'fresh', ['p1', 'r1']])
  rerender({ id: 'r2' })
  await settle()
  expect([result.current.run, result.current.state]).toEqual([null, 'unknown'])
})

test('one that is not there is said once a read answered: no session, freshly read', async () => {
  const { result } = renderHook(() => useRun('p1', 'gone'))
  expect(result.current.state).toBe('unknown')
  await settle()
  expect([result.current.run, result.current.state]).toEqual([null, 'fresh'])
})

test('read before its page opens, it is there in the page\'s first frame; an ended one\'s log is read with it, a working one\'s is not', async () => {
  onRun.mockResolvedValue(run())
  readSessionAhead('p1', 'r1', true)
  readSessionAhead('p1', 'r5', false)
  await settle()
  expect(onAgent.mock.calls.map(call => call[1])).toEqual(['r1'])
  const { result } = renderHook(() => useRun('p1', 'r1'))
  expect(result.current.run?.title).toBe('Cart page')
})

test('one just started is read often until it has its branch and its name, then at the page\'s own pace', async () => {
  onRun.mockResolvedValue(null)
  renderHook(() => useRun('p1', 'r1', true))
  await settle()
  const reads = async (ms: number) => {
    const before = onRun.mock.calls.length
    await settle(ms)
    return onRun.mock.calls.length - before
  }
  expect(await reads(2000)).toBeGreaterThanOrEqual(4)
  onRun.mockResolvedValue(run({ status: 'running' }))
  await settle(1000)
  expect(await reads(4000)).toBeLessThanOrEqual(2)
})
