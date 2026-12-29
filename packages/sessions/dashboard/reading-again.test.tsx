import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { READING_AGAIN_MS, useReadingAgain } from './reading-again.js'

describe('useReadingAgain', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('asks usage again soon while its answer says a newer reading is being taken, and stops once it is in', () => {
    vi.useFakeTimers()
    const reload = vi.fn()
    const { rerender } = renderHook(({ usage }) => useReadingAgain(usage, reload), { initialProps: { usage: { claude: [], reading: true } as unknown } })
    vi.advanceTimersByTime(READING_AGAIN_MS)
    expect(reload).toHaveBeenCalledTimes(1)
    rerender({ usage: { claude: [], reading: true } })
    vi.advanceTimersByTime(READING_AGAIN_MS)
    expect(reload).toHaveBeenCalledTimes(2)
    rerender({ usage: { claude: [] } })
    vi.advanceTimersByTime(10 * READING_AGAIN_MS)
    expect(reload).toHaveBeenCalledTimes(2)
  })
})
