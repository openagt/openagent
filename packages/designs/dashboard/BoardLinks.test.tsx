import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { DesignCanvas } from './DesignCanvas.js'
import { designsHost } from './test-host.js'

// A link between two boards, as the bridge in a board says it pressed (`../src/bridge.ts`), and a
// frame that went elsewhere all the same. jsdom lays nothing out: the canvas is told it is 1000 by 600.

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly told: ResizeObserverCallback) {}
      observe() {
        this.told([{ contentRect: { width: 1000, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
      }
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.unstubAllGlobals()
})

const DESIGN = {
  title: 'Repairs',
  status: 'open' as const,
  boards: [
    { file: 'landing.html', title: 'Landing', x: 0, y: 0, w: 1280, h: 800 },
    { file: 'booking.html', title: 'Booking', x: 1400, y: 200, w: 1280, h: 800 },
  ],
}

function show(more: object = {}) {
  const onView = vi.fn()
  const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
  renderWithHost(<DesignCanvas design={DESIGN} written={{ 'landing.html': '1', 'booking.html': '2' }} at={{ projectId: 'p', folder: '2026-12-13_repairs' }} fitKey="repairs" onView={onView} {...more} />, host)
  return { onView }
}

/** A board's frame, once its page loaded (jsdom draws no srcdoc, but loads the frame once), and what its bridge says to the canvas. */
async function boardOf(title: string) {
  const frame = (await screen.findByTitle(title)) as HTMLIFrameElement
  await new Promise(resolve => {
    frame.addEventListener('load', resolve, { once: true })
    setTimeout(resolve, 300)
  })
  const page = frame.contentWindow!
  return { frame, say: (data: object) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: page }))) }
}
const cover = (file: string) => document.querySelector<HTMLElement>(`[data-board-cover="${file}"]`)!
const title = (file: string) => document.querySelector<HTMLElement>(`[data-board-title="${file}"]`)!
const place = (file: string) => [Number.parseFloat(cover(file).style.left), Number.parseFloat(cover(file).style.top)]

describe('a link between two boards', () => {
  test('on the canvas, the view moves to the board linked, which stands where the board pressed stood, and is the one in use', async () => {
    show()
    const landing = await boardOf('Landing')
    fireEvent.doubleClick(cover('landing.html'))
    expect(title('landing.html').textContent).toContain('In use: Esc to leave')
    const [left, top] = place('landing.html')

    landing.say({ designs: 'go', file: 'booking.html' })
    expect(place('booking.html')[0]).toBeCloseTo(left!, 3)
    expect(place('booking.html')[1]).toBeCloseTo(top!, 3)
    expect(title('booking.html').textContent).toContain('In use: Esc to leave')
    expect(title('landing.html').textContent).not.toContain('In use')
    expect(screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent, 'at the zoom it had').toBe('34%')

    // A file that is no board of the design, or no board's file at all: nothing moves.
    landing.say({ designs: 'go', file: 'prices.html' })
    landing.say({ designs: 'go', file: '../design.json' })
    expect(place('booking.html')[0]).toBeCloseTo(left!, 3)
    expect(title('booking.html').textContent).toContain('In use')
  })

  test('a board not in use that says a link was pressed (a control of its own) moves the view, and none is in use', async () => {
    show()
    const landing = await boardOf('Landing')
    const [left] = place('landing.html')
    landing.say({ designs: 'go', file: 'booking.html' })
    expect(place('booking.html')[0]).toBeCloseTo(left!, 3)
    expect(document.querySelector('[data-use-hint]')).toBeNull()
  })

  test('alone, the board linked is shown in its place, sized as the one before; the page is told', async () => {
    const { onView } = show({ start: { board: 'landing.html', size: 'fill' } })
    expect(await screen.findByRole('toolbar', { name: 'Landing, shown alone' })).toBeTruthy()
    const landing = await boardOf('Landing')
    landing.say({ designs: 'go', file: 'booking.html' })
    expect(await screen.findByRole('toolbar', { name: 'Booking, shown alone' })).toBeTruthy()
    expect(await screen.findByTitle('Booking')).toBeTruthy()
    expect(screen.queryByTitle('Landing')).toBeNull()
    expect(onView).toHaveBeenLastCalledWith({ board: 'booking.html', size: 'fill' })
  })
})

describe('a board in its frame', () => {
  test('Escape pressed in a board in use is the page\'s Escape: the board is left, the keyboard the page\'s again', async () => {
    show()
    const landing = await boardOf('Landing')
    fireEvent.doubleClick(cover('landing.html'))
    landing.frame.focus()
    expect(document.activeElement).toBe(landing.frame)
    landing.say({ designs: 'escape' })
    expect(document.querySelector('[data-use-hint]')).toBeNull()
    expect(document.activeElement).not.toBe(landing.frame)
  })

  test('a frame whose page went elsewhere (a script set its address) is drawn again: a new frame, its board in it', async () => {
    show()
    const { frame } = await boardOf('Landing')
    const srcDoc = frame.getAttribute('srcdoc')
    // It loads a second time for the same page: what it shows now is not its board.
    fireEvent.load(frame)
    const again = screen.getByTitle('Landing')
    expect(again).not.toBe(frame)
    expect(again.getAttribute('srcdoc')).toBe(srcDoc)
    expect(frame.isConnected).toBe(false)
  })
})
