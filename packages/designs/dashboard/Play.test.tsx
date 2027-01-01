import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { DesignCanvas } from './DesignCanvas.js'
import { filledPlace, fillsByItself } from './lib/play.js'
import { designsHost } from './test-host.js'
import type { Comment } from '../src/thread.js'

// The boards played, as a prototype is clicked through: from the ▷ over a board, or the alone
// bar's Play. jsdom lays nothing out: the canvas is told it is 1000 by 600.

beforeEach(() => {
  Element.prototype.getAnimations ??= () => []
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

const LANDING = { file: 'landing.html', title: 'Landing', x: 0, y: 0, w: 1280, h: 800 }
const BOOKING = { file: 'booking.html', title: 'Booking', x: 1400, y: 0, w: 1280, h: 800 }
const DESIGN = { title: 'Repairs', status: 'open' as const, boards: [LANDING, BOOKING] }
const PIN: Comment = { id: 'c1', kind: 'ask', board: 'landing.html', at: [100, 100], marks: [], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Make it green', replies: [] }

function show(more: object = {}, design: object = DESIGN) {
  const onView = vi.fn()
  const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
  renderWithHost(<DesignCanvas design={design as typeof DESIGN} written={{ 'landing.html': '1', 'booking.html': '2' }} at={{ projectId: 'p', folder: '2026-12-13_repairs' }} fitKey="repairs" comments={[PIN]} onSend={vi.fn()} onView={onView} {...more} />, host)
  return { onView }
}
/** What the bridge in the board shown says to the canvas, once its page loaded (jsdom draws no srcdoc, but loads the frame once). */
async function boardSays(title: string) {
  const frame = (await screen.findByTitle(title)) as HTMLIFrameElement
  await new Promise(resolve => {
    frame.addEventListener('load', resolve, { once: true })
    setTimeout(resolve, 300)
  })
  const page = frame.contentWindow!
  return { frame, say: (data: object) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: page }))) }
}
const alone = () => document.querySelector<HTMLElement>('[data-board-alone]')
const cover = (file: string) => document.querySelector<HTMLElement>(`[data-board-cover="${file}"]`)!
const tools = () => within(screen.getByRole('toolbar', { name: 'Tools' })).getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)
const px = (value: string) => Number.parseFloat(value)

describe('the boards played', () => {
  test('the ▷ over a board plays from it: the board alone and its own to press, Ask the agent the only tool, no pin over it; a link goes to its board, Restart back to the first, Escape back to all boards', async () => {
    const { onView } = show()
    await screen.findByTitle('Landing')
    expect(document.querySelector('[data-pin="c1"]')).toBeTruthy()
    fireEvent.pointerEnter(cover('landing.html'))
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-board-icons="landing.html"]')!).getByRole('button', { name: 'Play from Landing: click through the boards' }))

    const bar = await screen.findByRole('toolbar', { name: 'Landing, shown alone' })
    expect(within(bar).getByRole('button', { name: 'Play' }).getAttribute('aria-pressed')).toBe('true')
    expect(onView).toHaveBeenLastCalledWith({ board: 'landing.html', play: true })
    expect(screen.queryByTitle('Booking'), 'the other boards are not drawn').toBeNull()
    // The board is the page itself: nothing of the canvas is over it, or takes its presses.
    expect(cover('landing.html').className).toContain('pointer-events-none')
    expect(cover('landing.html').className).not.toContain('ring-primary')
    expect(document.querySelector('[data-pin]')).toBeNull()
    expect(tools()).toEqual(['Ask the agent'])
    // No key picks a tool.
    fireEvent.keyDown(window, { key: 'p' })
    expect(tools()).toEqual(['Ask the agent'])

    // A link pressed in it to another board: that board in its place, the bar's title with it.
    const landing = await boardSays('Landing')
    landing.say({ designs: 'go', file: 'booking.html' })
    const onBooking = await screen.findByRole('toolbar', { name: 'Booking, shown alone' })
    expect(await screen.findByTitle('Booking')).toBeTruthy()
    expect(within(onBooking).getByRole('button', { name: 'Play' }).getAttribute('aria-pressed'), 'still played').toBe('true')
    expect(onView).toHaveBeenLastCalledWith({ board: 'booking.html', play: true })
    expect(cover('booking.html').className).toContain('pointer-events-none')

    // Restart: the board played first, drawn anew.
    fireEvent.click(within(onBooking).getByRole('button', { name: 'Restart' }))
    expect(await screen.findByRole('toolbar', { name: 'Landing, shown alone' })).toBeTruthy()
    const first = await boardSays('Landing')
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }))
    await waitFor(() => expect(screen.getByTitle('Landing'), 'on the first board already: it starts over').not.toBe(first.frame))

    // Escape, pressed in the board: back to all the boards, where it was started.
    const again = await boardSays('Landing')
    again.say({ designs: 'escape' })
    expect(alone()).toBeNull()
    expect(await screen.findByTitle('Booking')).toBeTruthy()
    expect(onView).toHaveBeenLastCalledWith({})
    expect(tools()).toContain('Pen')
    expect(document.querySelector('[data-pin="c1"]')).toBeTruthy()
  })

  test("the alone bar's Play plays the board shown, and stops; Escape leaves Play for the board alone, then the board alone for all of them", async () => {
    const { onView } = show({ start: { board: 'landing.html' } })
    const bar = await screen.findByRole('toolbar', { name: 'Landing, shown alone' })
    const play = () => within(bar).getByRole('button', { name: 'Play' })
    expect(play().getAttribute('aria-pressed')).toBe('false')
    expect(within(bar).queryByRole('button', { name: 'Restart' })).toBeNull()
    expect(cover('landing.html').className).not.toContain('pointer-events-none')
    expect(tools()).toContain('Pen')

    fireEvent.click(play())
    expect(play().getAttribute('aria-pressed')).toBe('true')
    expect(within(bar).getByRole('button', { name: 'Restart' })).toBeTruthy()
    expect(cover('landing.html').className).toContain('pointer-events-none')
    expect(tools()).toEqual(['Ask the agent'])
    expect(onView).toHaveBeenLastCalledWith({ board: 'landing.html', play: true })
    fireEvent.click(play())
    expect(tools()).toContain('Pen')
    expect(onView).toHaveBeenLastCalledWith({ board: 'landing.html' })

    fireEvent.click(play())
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(play().getAttribute('aria-pressed'), 'the board alone still, no longer played').toBe('false')
    expect(alone()).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(alone()).toBeNull()
  })

  test('a link opens the design played on a board; the back arrow goes to all the boards, nothing played', async () => {
    const { onView } = show({ start: { board: 'booking.html', play: true } })
    const bar = await screen.findByRole('toolbar', { name: 'Booking, shown alone' })
    expect(within(bar).getByRole('button', { name: 'Play' }).getAttribute('aria-pressed')).toBe('true')
    expect(tools()).toEqual(['Ask the agent'])
    // Restart goes to the board the link opened on.
    ;(await boardSays('Booking')).say({ designs: 'go', file: 'landing.html' })
    fireEvent.click(within(await screen.findByRole('toolbar', { name: 'Landing, shown alone' })).getByRole('button', { name: 'Restart' }))
    expect(await screen.findByRole('toolbar', { name: 'Booking, shown alone' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back to all boards' }))
    expect(alone()).toBeNull()
    expect(onView).toHaveBeenLastCalledWith({})
    // Opened alone again, it is not played.
    fireEvent.pointerEnter(cover('landing.html'))
    fireEvent.click(screen.getByRole('button', { name: 'Open Landing alone' }))
    expect(within(await screen.findByRole('toolbar', { name: 'Landing, shown alone' })).getByRole('button', { name: 'Play' }).getAttribute('aria-pressed')).toBe('false')
  })

  test('played, a board that fills has the whole width of the view, to its foot: a page laid out at that width, a board of a fixed size drawn at its own and scaled', async () => {
    // A fixed board, 1280 wide in a view of 1000: scaled to it, its frame as tall as what the view shows of it.
    show({ start: { board: 'landing.html', size: 'fill', play: true } })
    const fixed = (await screen.findByTitle('Landing')) as HTMLIFrameElement
    expect([px(alone()!.style.left), px(alone()!.style.top), px(alone()!.style.width), px(alone()!.style.height)]).toEqual([0, 40, 1000, 560])
    expect(px(fixed.style.width)).toBe(1280)
    expect(px(fixed.style.height)).toBeCloseTo(560 * 1.28, 3)
    expect(fixed.style.transform).toBe('scale(0.78125)')
    // Fitted, it is as it is alone: all of it in the view.
    fireEvent.click(screen.getByRole('radio', { name: 'Fit' }))
    expect(px(alone()!.style.width)).toBeCloseTo(1280 * (480 / 800), 1)
    cleanup()

    // A page fills by itself: laid out at the view's width, not scaled.
    show({ start: { board: 'landing.html', play: true } }, { ...DESIGN, boards: [{ ...LANDING, page: true }, BOOKING] })
    const page = (await screen.findByTitle('Landing')) as HTMLIFrameElement
    expect([px(alone()!.style.left), px(alone()!.style.width), px(alone()!.style.height)]).toEqual([0, 1000, 560])
    expect([px(page.style.width), px(page.style.height), page.style.transform]).toEqual([1000, 560, ''])
    // Not played, it has room around it.
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect([px(alone()!.style.left), px(alone()!.style.width)]).toEqual([24, 952])
  })

  test('a page, and a desktop screen taller than wide, fill the view by themselves; any other board fits', () => {
    expect([fillsByItself({ page: true, w: 1280, h: 800 }), fillsByItself({ w: 1280, h: 4200 }), fillsByItself({ w: 1280, h: 800 }), fillsByItself({ w: 390, h: 844 })]).toEqual([true, true, false, false])
  })

  test('where a board played stands when it fills the view', () => {
    expect(filledPlace({ ...LANDING, page: true }, { w: 1000, h: 600 }, [0, 120])).toEqual({ file: 'landing.html', left: 0, top: 40, w: 1000, h: 560, scale: 1, scrollX: 0, scrollY: 120 })
    // A phone's board in a wide view: drawn bigger, its frame showing as much of it as the view has room for.
    expect(filledPlace({ ...LANDING, w: 400, h: 800 }, { w: 1000, h: 600 }, [0, 0])).toEqual({ file: 'landing.html', left: 0, top: 40, w: 400, h: 224, scale: 2.5, scrollX: 0, scrollY: 0 })
  })
})
