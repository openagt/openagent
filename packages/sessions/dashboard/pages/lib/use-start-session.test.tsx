import { describe, test, expect, vi, afterEach } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

const startSession = vi.hoisted(() => vi.fn())
vi.mock('../../parts/server.js', () => ({ projectSessions: { start: startSession } }))

import { useStartSession } from './use-start-session.js'

afterEach(() => {
  cleanup()
  startSession.mockReset()
})

describe('useStartSession', () => {
  test('a start that answers a session is one call, with the picks it was given', async () => {
    startSession.mockResolvedValue({ ok: true, sessionId: 'r1' })
    const { result } = renderHook(() => useStartSession())
    let started: unknown
    await act(async () => void (started = await result.current.start('p1', 'go', { options: { 'agent-driver': { model: 'opus' } } })))
    expect(started).toEqual({ ok: true, sessionId: 'r1' })
    expect(startSession).toHaveBeenCalledTimes(1)
    expect(startSession).toHaveBeenCalledWith('p1', { prompt: 'go', options: { 'agent-driver': { model: 'opus' } } })
    expect(result.current.error).toBeNull()
  })

  test('a refusal is shown as it is, and answers no session', async () => {
    startSession.mockResolvedValue({ ok: false, error: 'Claude Code is not signed in.' })
    const { result } = renderHook(() => useStartSession())
    let started: unknown = 'not yet'
    await act(async () => void (started = await result.current.start('p1', 'go')))
    expect(started).toBeUndefined()
    expect(result.current.error).toBe('Claude Code is not signed in.')
    expect(result.current.busy).toBe(false)
  })
})
