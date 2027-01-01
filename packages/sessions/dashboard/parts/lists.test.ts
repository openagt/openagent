import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ModuleSession } from '../../src/in-dashboard/module-sessions.js'

const listed = vi.hoisted(() => vi.fn())
vi.mock('./server.js', () => ({ projectSessions: { listed } }))

const { readSessions } = await import('./lists.js')

const sessions = (id: string): ModuleSession[] => [{ id, status: 'done', startedAt: '2026-10-26T10:00:00.000Z' }]

describe('readSessions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    listed.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  test('two cards asking the same at once, or soon after, ask OpenAgent once; another question is its own read', async () => {
    listed.mockResolvedValue(sessions('a1'))
    const [hot, again] = await Promise.all([readSessions('p-1', { ids: ['a1'] }), readSessions('p-1', { ids: ['a1'] })])
    expect(hot).toBe(again)
    expect(listed).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    await readSessions('p-1', { ids: ['a1'] })
    expect(listed).toHaveBeenCalledTimes(1) // answered a moment ago: that answer serves
    await readSessions('p-1', { ids: ['a2'] })
    expect(listed).toHaveBeenLastCalledWith('p-1', { ids: ['a2'] })
    expect(listed).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3000)
    await readSessions('p-1', { ids: ['a1'] })
    expect(listed).toHaveBeenCalledTimes(3) // too old to serve
  })

  test('a failed read is not handed to the next asker', async () => {
    listed.mockRejectedValueOnce(new Error('down')).mockResolvedValue(sessions('a1'))
    await expect(readSessions('p-2')).rejects.toThrow('down')
    expect(await readSessions('p-2')).toEqual(sessions('a1'))
    expect(listed).toHaveBeenCalledTimes(2)
  })
})
