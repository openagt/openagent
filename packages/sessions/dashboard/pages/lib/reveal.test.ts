import { afterEach, describe, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { forgetReveals, revealScreen, useRevealedScreen } from './reveal.js'

afterEach(() => forgetReveals())

describe('revealScreen', () => {
  test('each ask for a page\'s live screen is a new one, and another page\'s is not this page\'s', () => {
    const { result } = renderHook(() => useRevealedScreen('p1/r1'))
    expect(result.current).toBeUndefined()
    act(() => revealScreen('p1/r1'))
    const first = result.current!.at
    act(() => revealScreen('p1/other'))
    expect(result.current!.at).toBe(first)
    act(() => revealScreen('p1/r1'))
    expect(result.current!.at).toBeGreaterThan(first)
  })
})
