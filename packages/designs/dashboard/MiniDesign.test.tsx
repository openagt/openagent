import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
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

test("a card's picture is fitted at its own zoom, where the canvas's dots are faded out: none", () => {
  const { container } = renderWithHost(
    <MiniDesign design={DESIGN} written={{}} at={{ projectId: 'p', folder: '2026-12-11_cart' }} />,
    designsHost(() => null),
  )
  // Fitted in 368 by 112 (16 of padding): 368 / 2680 wide, 14%, where dots 20 apart would be 2.7 apart.
  const board = container.querySelector<HTMLElement>('[style*="left"]')!
  expect(parseFloat(board.style.width)).toBeCloseTo((1280 * 368) / 2680, 3)
  expect(container.querySelector('pattern')).toBeNull()
})

test("a card's boards are read and drawn only once the card is near the window: a light skeleton each until then, and until its page has loaded; with no web font; one not written yet is grey", async () => {
  // The card is told it is near the window only when the test says, as an IntersectionObserver would.
  let comeNear: () => void = () => {}
  const watched: { rootMargin?: string | undefined }[] = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(told: IntersectionObserverCallback, how?: IntersectionObserverInit) {
        watched.push({ rootMargin: how?.rootMargin })
        comeNear = () => told([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      observe() {}
      disconnect() {}
    },
  )
  const asked = vi.fn(async () => new Response('@font-face{font-family:Inter}'))
  vi.stubGlobal('fetch', asked)
  const read: string[] = []
  const host = designsHost((name, input) => {
    if (name !== 'board') return null
    read.push(String(input['file']))
    return { html: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><p>today</p>' }
  })
  // jsdom says a frame has loaded as soon as it is there: held back here until the test says so, as a browser drawing a page.
  let loading = true
  const held = (event: Event) => loading && event.stopImmediatePropagation()
  document.addEventListener('load', held, true)
  onTestFinished(() => document.removeEventListener('load', held, true))
  const { container } = renderWithHost(<MiniDesign design={DESIGN} written={{ 'today.html': '1' }} at={{ projectId: 'p', folder: '2026-12-11_far' }} />, host)
  const skeletons = () => container.querySelectorAll('[data-board-skeleton]')
  // Far from the window: the shape of a page, nothing read, no frame.
  expect(skeletons()).toHaveLength(1)
  expect(watched).toEqual([{ rootMargin: '300px' }])
  expect(container.querySelector('[data-unwritten]')!.className, 'the board not written yet').toContain('bg-muted')
  await new Promise(done => setTimeout(done, 20))
  expect(read).toEqual([])
  expect(container.querySelector('iframe')).toBeNull()
  // Near: read and drawn, the skeleton over it until its page has loaded.
  act(() => comeNear())
  const frame = await screen.findByTitle<HTMLIFrameElement>('Today')
  expect(read).toEqual(['today.html'])
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.srcdoc).toContain('<p>today</p>')
  expect(frame.srcdoc, 'no web font at this size').not.toContain('fonts.googleapis.com')
  expect(asked).not.toHaveBeenCalled()
  await new Promise(done => setTimeout(done, 30))
  expect(skeletons()).toHaveLength(1)
  loading = false
  fireEvent.load(frame)
  await waitFor(() => expect(skeletons()).toHaveLength(0))
})
