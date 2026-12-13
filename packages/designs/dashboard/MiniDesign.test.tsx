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

test("a card's boards are the small pictures the server keeps, as long as the card shows them in the screen's pixels, read only once the card is near the window, drawn ahead while it is far: a light skeleton each until then, and until its picture is there; the picture of a board as it was shows while the new one is drawn; one not written yet is grey", async () => {
  vi.stubGlobal('devicePixelRatio', 2)
  // The card is told where it is only when the test says, as an IntersectionObserver would.
  let comeNear: () => void = () => {}
  let beFar: () => void = () => {}
  const watched: { rootMargin?: string | undefined }[] = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(told: IntersectionObserverCallback, how?: IntersectionObserverInit) {
        watched.push({ rootMargin: how?.rootMargin })
        comeNear = () => told([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
        beFar = () => told([{ isIntersecting: false } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      observe() {}
      disconnect() {}
    },
  )
  // The board was rewritten since its picture was drawn: the server answers the old one at once, and the new one once the test says it is drawn.
  const asked: object[] = []
  const ahead: object[] = []
  let drawn: (thumb: { png: string }) => void = () => {}
  const host = designsHost(() => null, [], {
    call: async (_projectId, name, input: { fresh?: boolean }) => {
      if (name === 'thumbAhead') ahead.push(input)
      if (name !== 'thumb') return { ok: true, output: null }
      asked.push(input)
      return { ok: true, output: input.fresh ? await new Promise(done => (drawn = done)) : { png: 'b2xk', stale: true } }
    },
  })
  const folder = '2026-12-11_far'
  const { container } = renderWithHost(<MiniDesign design={{ ...DESIGN, status: 'picked', picked: 'today.html' }} written={{ 'today.html': '1' }} at={{ projectId: 'p', folder }} />, host)
  const skeletons = () => container.querySelectorAll('[data-board-skeleton]')
  // Far from the window: the shape of a page, nothing read.
  expect(skeletons()).toHaveLength(1)
  expect(watched).toEqual([{ rootMargin: '300px' }])
  expect(container.querySelector('[data-unwritten]')!.className, 'the board not written yet').toContain('bg-muted')
  await new Promise(done => setTimeout(done, 20))
  expect(asked).toEqual([])
  expect(ahead, 'nothing asked before the page says where the card is').toEqual([])
  // Far: its picture drawn ahead by the server, nothing read back. The board is 1,280 wide, shown 176 wide (368 / 2680 of it), 352 pixels on a screen of two to one: drawn 640 long, the next step.
  const side = 640
  act(() => beFar())
  await waitFor(() => expect(ahead).toEqual([{ folder, file: 'today.html', side }]))
  expect(asked).toEqual([])
  expect(container.querySelector('img')).toBeNull()
  // Near: its picture, the skeleton over it until it has loaded. No page is read, no frame drawn.
  act(() => comeNear())
  const picture = await waitFor(() => {
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    return img!
  })
  expect(picture.src).toBe('data:image/png;base64,b2xk')
  expect(picture.parentElement!.className, 'the board picked').toContain('ring-success')
  expect(skeletons()).toHaveLength(1)
  fireEvent.load(picture)
  await waitFor(() => expect(skeletons()).toHaveLength(0))
  // The new one, once drawn, in its place.
  await waitFor(() => expect(asked).toEqual([{ folder, file: 'today.html', side }, { folder, file: 'today.html', side, fresh: true }]))
  expect(ahead, 'asked ahead once').toHaveLength(1)
  await act(async () => drawn({ png: 'bmV3' }))
  await waitFor(() => expect(container.querySelector('img')!.src).toBe('data:image/png;base64,bmV3'))
  expect(container.querySelector('iframe')).toBeNull()
  expect(skeletons()).toHaveLength(0)
})

test("where the server has no picture to give (no Chrome on its computer), the card draws the board's page itself, in a frame, with no web font", async () => {
  const asked = vi.fn(async () => new Response('@font-face{font-family:Inter}'))
  vi.stubGlobal('fetch', asked)
  const read: string[] = []
  const host = designsHost((name, input) => {
    read.push(`${name} ${String(input['file'])}`)
    return name === 'board' ? { html: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><p>today</p>' } : null
  })
  // jsdom says a frame has loaded as soon as it is there: held back here until the test says so, as a browser drawing a page.
  let loading = true
  const held = (event: Event) => loading && event.stopImmediatePropagation()
  document.addEventListener('load', held, true)
  onTestFinished(() => document.removeEventListener('load', held, true))
  const { container } = renderWithHost(<MiniDesign design={DESIGN} written={{ 'today.html': '1' }} at={{ projectId: 'p', folder: '2026-12-11_frame' }} />, host)
  const skeletons = () => container.querySelectorAll('[data-board-skeleton]')
  const frame = await screen.findByTitle<HTMLIFrameElement>('Today')
  expect(read).toEqual(['thumb today.html', 'board today.html'])
  expect(container.querySelector('img')).toBeNull()
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.srcdoc).toContain('<p>today</p>')
  expect(frame.srcdoc, 'no web font at this size').not.toContain('fonts.googleapis.com')
  expect(asked).not.toHaveBeenCalled()
  // The skeleton stays over it until its page has loaded.
  await new Promise(done => setTimeout(done, 30))
  expect(skeletons()).toHaveLength(1)
  loading = false
  fireEvent.load(frame)
  await waitFor(() => expect(skeletons()).toHaveLength(0))
})
