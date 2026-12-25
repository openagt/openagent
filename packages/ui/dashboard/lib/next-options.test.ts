import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { RunOptions } from '@openagt/hooks'
import { READ_GRACE_MS, keepSentPick, sentPickRead, useRecordedOptions } from './next-options.js'

// A model and an effort sent with a message stay in view until the session settles them (#3004): taken, the record says them;
// read and not taken (a model its agent does not list, one smaller than the conversation), or taken in part (an effort its model
// does not take), the box goes by the record again.

const OPUS: RunOptions = { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high' } }
const slice = (options: RunOptions | undefined) => options?.['agent-driver']

afterEach(() => vi.useRealTimers())

describe("a session's sent pick", () => {
  test('read and not taken: shown until the record has had its time, then gone', () => {
    vi.useFakeTimers()
    const shown = renderHook(({ options }) => useRecordedOptions('p', 'refused', options), { initialProps: { options: OPUS } })
    act(() => keepSentPick('p', 'refused', 'm1', { 'agent-driver': { driver: 'claude-code', model: 'gpt-6-sol', effort: 'high' } }, OPUS))
    expect(slice(shown.result.current)?.model).toBe('gpt-6-sol')
    // Not read yet: it stays, however long the turn takes.
    act(() => sentPickRead('p', 'refused', () => false, 3))
    act(() => vi.advanceTimersByTime(READ_GRACE_MS * 4))
    expect(slice(shown.result.current)?.model).toBe('gpt-6-sol')
    act(() => sentPickRead('p', 'refused', id => id === 'm1', 4))
    act(() => vi.advanceTimersByTime(READ_GRACE_MS - 1))
    expect(slice(shown.result.current)?.model).toBe('gpt-6-sol')
    act(() => vi.advanceTimersByTime(1))
    expect(shown.result.current).toBe(OPUS)
  })

  test('read and taken in part: gone as soon as the record says another model or effort', () => {
    const shown = renderHook(({ options }) => useRecordedOptions('p', 'trimmed', options), { initialProps: { options: OPUS } })
    act(() => keepSentPick('p', 'trimmed', 'm1', { 'agent-driver': { driver: 'claude-code', model: 'fable', effort: 'low' } }, OPUS))
    act(() => sentPickRead('p', 'trimmed', () => true, 4))
    expect(slice(shown.result.current)?.effort).toBe('low')
    const took: RunOptions = { 'agent-driver': { driver: 'claude-code', model: 'fable', effort: 'medium' } }
    shown.rerender({ options: took })
    expect(shown.result.current).toBe(took)
  })

  test('sent to an ended session: read once a prompt began after the pick was seen', () => {
    vi.useFakeTimers()
    const shown = renderHook(({ options }) => useRecordedOptions('p', 'ended', options), { initialProps: { options: OPUS } })
    act(() => keepSentPick('p', 'ended', undefined, { 'agent-driver': { driver: 'claude-code', model: 'haiku' } }, OPUS))
    act(() => sentPickRead('p', 'ended', () => true, 3))
    act(() => sentPickRead('p', 'ended', () => true, 3))
    act(() => vi.advanceTimersByTime(READ_GRACE_MS))
    expect(slice(shown.result.current)?.model).toBe('haiku')
    act(() => sentPickRead('p', 'ended', () => true, 4))
    act(() => vi.advanceTimersByTime(READ_GRACE_MS))
    expect(shown.result.current).toBe(OPUS)
  })
})
