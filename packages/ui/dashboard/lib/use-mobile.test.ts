import { afterEach, describe, expect, test } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useHovers, useIsMobile, useIsNarrow } from './use-mobile.js'

const had = window.matchMedia
afterEach(() => {
  cleanup()
  window.matchMedia = had
})

describe('useIsMobile', () => {
  test('a browser that cannot say how wide it is reads as a wide screen', () => {
    expect(renderHook(() => useIsMobile()).result.current).toBe(false)
  })

  test('a phone is read as one at the first paint, and the answer follows the screen', () => {
    let matches = true
    const listeners = new Set<() => void>()
    const asked: string[] = []
    window.matchMedia = ((media: string) => {
      asked.push(media)
      return {
        get matches() {
          return matches
        },
        media,
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      }
    }) as unknown as typeof window.matchMedia

    const seen: boolean[] = []
    const { result, unmount } = renderHook(() => {
      const mobile = useIsMobile()
      seen.push(mobile)
      return mobile
    })
    // Never a wide first paint on a phone: the sidebar would show for a frame.
    expect(seen[0]).toBe(true)
    // Word for word what Tailwind's `max-md` asks, so the classes and the hook never disagree.
    expect(asked[0]).toBe('(width < 48rem)')

    matches = false
    act(() => listeners.forEach(listener => listener()))
    expect(result.current).toBe(false)

    unmount()
    expect(listeners.size).toBe(0)
  })
})

test('a screen between a phone and a wide one is narrow, and no phone', () => {
  // Word for word what Tailwind's `max-lg` asks.
  window.matchMedia = ((media: string) => ({ matches: media === '(width < 64rem)', media, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
  expect(renderHook(() => [useIsMobile(), useIsNarrow()]).result.current).toEqual([false, true])
})

test('a press may wait for the pointer only on a screen wider than a phone\'s with a mouse', () => {
  let said = ''
  let matches = true
  window.matchMedia = ((media: string) => ((said = media), { matches, media, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
  expect(renderHook(() => useHovers()).result.current).toBe(true)
  // Tailwind's `md` and `group-hover` (which asks `hover: hover`), and a pointer that hits a small press.
  expect(said).toBe('(width >= 48rem) and (hover: hover) and (pointer: fine)')
  matches = false
  expect(renderHook(() => useHovers()).result.current).toBe(false)
})
