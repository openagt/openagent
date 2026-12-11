import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { renderWithHost } from '@openagt/ui/module/testing'
import { MiniDesign } from './MiniDesign.js'
import { designsHost } from './test-host.js'

// jsdom lays nothing out: the card's picture is told it is 400 by 144, as a ResizeObserver would.
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly told: ResizeObserverCallback) {}
      observe() {
        this.told([{ contentRect: { width: 400, height: 144 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
      }
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const DESIGN = {
  title: 'Cart',
  status: 'open' as const,
  boards: [
    { file: 'today.html', title: 'Today', x: 0, y: 0, w: 1280, h: 800 },
    { file: 'a.html', title: 'A · Side', x: 1400, y: 0, w: 1280, h: 800 },
  ],
}

test("a card's picture has the canvas's dots at its own zoom, kept to 100%'s look below it, their tile where its boards' origin is", () => {
  const { container } = renderWithHost(
    <MiniDesign design={DESIGN} written={{}} at={{ projectId: 'p', folder: '2026-12-11_cart' }} />,
    designsHost(() => null),
  )
  // Fitted in 368 by 112 (16 of padding): 368 / 2680 wide.
  const scale = 368 / 2680
  const board = container.querySelector<HTMLElement>('[style*="left"]')!
  expect(parseFloat(board.style.width)).toBeCloseTo(1280 * scale, 3)
  const pattern = container.querySelector('pattern')!
  // Drawn at 14%: the dots as the canvas has them at 100%, a 1px dot every 20.
  expect(pattern.getAttribute('width')).toBe('20')
  expect(pattern.querySelector('circle')!.getAttribute('r')).toBe('0.5')
  expect(Number(pattern.getAttribute('x'))).toBeCloseTo(parseFloat(board.style.left) % 20, 3)
  expect(Number(pattern.getAttribute('y'))).toBeCloseTo(parseFloat(board.style.top) % 20, 3)
})
