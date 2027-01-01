import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ModuleAgent } from '../../src/in-dashboard/module-agents.js'

const listed = vi.hoisted(() => vi.fn())
vi.mock('./server.js', () => ({ projectSessions: { listed } }))

const { readAgents } = await import('./lists.js')

const sessions = (id: string): ModuleAgent[] => [{ id, status: 'done', startedAt: '2026-10-26T10:00:00.000Z' }]

describe('readAgents', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    listed.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  test('two cards asking the same at once, or soon after, ask OpenAgent once; another question is its own read', async () => {
    listed.mockResolvedValue(sessions('a1'))
    const [hot, again] = await Promise.all([readAgents('p-1', { ids: ['a1'] }), readAgents('p-1', { ids: ['a1'] })])
    expect(hot).toBe(again)
    expect(listed).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    await readAgents('p-1', { ids: ['a1'] })
    expect(listed).toHaveBeenCalledTimes(1) // answered a moment ago: that answer serves
    await readAgents('p-1', { ids: ['a2'] })
    expect(listed).toHaveBeenLastCalledWith('p-1', { ids: ['a2'] })
    expect(listed).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3000)
    await readAgents('p-1', { ids: ['a1'] })
    expect(listed).toHaveBeenCalledTimes(3) // too old to serve
  })

  test('a failed read is not handed to the next asker', async () => {
    listed.mockRejectedValueOnce(new Error('down')).mockResolvedValue(sessions('a1'))
    await expect(readAgents('p-2')).rejects.toThrow('down')
    expect(await readAgents('p-2')).toEqual(sessions('a1'))
    expect(listed).toHaveBeenCalledTimes(2)
  })
})
