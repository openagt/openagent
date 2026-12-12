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

test("a card's picture has the canvas's dots at its own zoom, a level of them on its boards' origin", () => {
  const { container } = renderWithHost(
    <MiniDesign design={DESIGN} written={{}} at={{ projectId: 'p', folder: '2026-12-11_cart' }} />,
    designsHost(() => null),
  )
  // Fitted in 368 by 112 (16 of padding): 368 / 2680 wide.
  const scale = 368 / 2680
  const board = container.querySelector<HTMLElement>('[style*="left"]')!
  expect(parseFloat(board.style.width)).toBeCloseTo(1280 * scale, 3)
  const pattern = container.querySelector('pattern')!
  // Drawn at 14%: the dots' 160 level, 22px apart on the screen, 1.1px each, as the canvas has them at 14%.
  const gap = 160 * scale
  expect(Number(pattern.getAttribute('width'))).toBeCloseTo(gap, 3)
  expect(Number(pattern.querySelector('circle')!.getAttribute('r'))).toBeCloseTo(gap / 40, 3)
  // Its dot, a quarter into the tile, is on the boards' origin, a whole number of gaps away.
  const off = (at: number, origin: number) => ((((at + gap / 4 - origin) % gap) + gap + gap / 2) % gap) - gap / 2
  expect(off(Number(pattern.getAttribute('x')), parseFloat(board.style.left))).toBeCloseTo(0, 3)
  expect(off(Number(pattern.getAttribute('y')), parseFloat(board.style.top))).toBeCloseTo(0, 3)
})
