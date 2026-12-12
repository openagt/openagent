import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { DesignCanvas } from './DesignCanvas.js'
import { designsHost } from './test-host.js'
import type { Comment } from '../src/thread.js'

// jsdom lays nothing out: the canvas is told it is 1000 by 600, as a ResizeObserver would.
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly told: ResizeObserverCallback) {}
      observe() {
        this.told([{ contentRect: { width: 1000, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
      }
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
  title: 'Cart',
  status: 'picked' as const,
  picked: 'a.html',
  boards: [
    { file: 'today.html', title: 'Today', x: 0, y: 0, w: 1280, h: 800 },
    { file: 'a.html', title: 'A · Side', x: 1400, y: 0, w: 1280, h: 800 },
  ],
}

function show() {
  const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
  renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" />, host)
  return host
}

describe('the canvas', () => {
  test('fits its boards, each in a sandboxed frame with no origin of the dashboard’s, its title above it', async () => {
    show()
    const frame = (await screen.findByTitle('A · Side')) as HTMLIFrameElement
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
    // The board's own page, after the bridge that tells the canvas its state and size.
    expect(frame.getAttribute('srcdoc')).toMatch(/^<script data-designs-bridge>[^]*<\/script><p>a\.html<\/p>$/)
    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByText('Picked')).toBeTruthy()
    // Fitted at 34% (904 / 2680): the dots' 80 level, 27px apart on the screen, 1.35px each.
    const pattern = document.querySelector('pattern')!
    expect(Number(pattern.getAttribute('width'))).toBeCloseTo((80 * 904) / 2680, 3)
    expect(Number(pattern.querySelector('circle')!.getAttribute('r'))).toBeCloseTo((80 * 904) / 2680 / 40, 3)
    // 2680 wide in 1000, 48 around it.
    expect(screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent).toBe('34%')
  })

  test('− and + zoom, the percent goes to 100%, Fit fits again, and the wheel zooms', async () => {
    show()
    const percent = await screen.findByRole('button', { name: /^Zoom \d+%/ })
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(percent.textContent).toBe('42%')
    fireEvent.click(percent)
    expect(percent.textContent).toBe('100%')
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    expect(percent.textContent).toBe('34%')
    act(() => {
      screen.getByRole('application').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 500, clientY: 300, bubbles: true, cancelable: true }))
    })
    expect(Number.parseInt(percent.textContent!)).toBeGreaterThan(34)
  })

  test('a drag pans, under one cover over every board while it lasts', async () => {
    show()
    const canvas = await screen.findByRole('application')
    const world = () => (canvas.querySelector(':scope > .origin-top-left') as HTMLElement).style.transform
    const dots = () => canvas.querySelector('pattern')!.getAttribute('x')
    const before = world()
    const dotsBefore = dots()
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
    canvas.setPointerCapture = () => {}
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 165, clientY: 130 })
    expect(world()).not.toBe(before)
    expect(dots()).not.toBe(dotsBefore)
    expect(canvas.querySelector('[data-pan-cover]')).toBeTruthy()
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 165, clientY: 130 })
    expect(canvas.querySelector('[data-pan-cover]')).toBeNull()
  })
})

describe('marking a board up', () => {
  // jsdom has neither: a drawing holds the pointer, and a menu closing waits on its animations.
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = () => {}
    Element.prototype.getAnimations ??= () => []
  })

  function markUp(comments: Comment[] = [], lit?: string) {
    const onSend = vi.fn(async (comment: object) => ({ ok: true as const, comment: { id: 'c1', ...comment } as unknown as Comment, session: 'run-1' }))
    const onState = vi.fn()
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" comments={comments} lit={lit} onSend={onSend} onState={onState} reach={{ name: 'Cart page design', words: 'It is running: it reads your ask now.' }} />, host)
    return { onSend, onState }
  }
  /** The board's frame answering as the bridge in it does: the element at a point, its state. */
  const answering = async (title: string, element: object | null) => {
    const frame = (await screen.findByTitle(title)) as HTMLIFrameElement
    // Its page loaded (jsdom draws no srcdoc, but loads the frame once): the window it has from now on.
    await new Promise(resolve => {
      frame.addEventListener('load', resolve, { once: true })
      setTimeout(resolve, 500)
    })
    const board = frame.contentWindow!
    const say = (data: object) => act(() => window.dispatchEvent(new MessageEvent('message', { data, source: board })))
    vi.spyOn(board, 'postMessage').mockImplementation(((asked: { designs: string; ask: number }) => {
      if (asked.designs === 'at') queueMicrotask(() => void say({ designs: 'at', ask: asked.ask, element }))
    }) as typeof board.postMessage)
    return say
  }

  test('the tools sit at the foot beside the zoom; Ask with nothing picked says what to do', async () => {
    markUp()
    const tools = await screen.findByRole('toolbar', { name: 'Tools' })
    for (const name of ['Select', 'Hand', 'Pen', 'Shapes', 'Sticky note: for people, it wakes nobody', 'Ask the agent', 'Zoom out', 'Fit']) expect(within(tools).getByRole('button', { name })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Select' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Ask the agent' }))
    expect(await screen.findByText(/Pick an element, or a board by its title, or draw on one/)).toBeTruthy()
  })

  test('an element picked, a drawing over it, and words: the ask goes with all three, in the state the board said', async () => {
    const { onSend, onState } = markUp()
    const element = { label: 'button · Pay', selector: 'button#pay', rect: { x: 10, y: 20, w: 100, h: 40 } }
    const say = await answering('A · Side', element)
    say({ designs: 'state', state: 'dark' })
    expect(onState).toHaveBeenCalledWith('a.html', 'dark')
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    fireEvent.pointerDown(cover, { button: 0, pointerId: 1, clientX: 700, clientY: 200 })
    fireEvent.pointerUp(cover, { button: 0, pointerId: 1, clientX: 700, clientY: 200 })
    await waitFor(() => expect(document.querySelector('[data-outline="picked"]')).toBeTruthy())

    // A shape picked from its menu, drawn outside the canvas, lets go of nothing.
    await openMenu(screen.getByRole('button', { name: 'Shapes' }))
    const box = await screen.findByRole('menuitem', { name: /Box/ })
    fireEvent.pointerDown(box, { button: 0, pointerId: 9 })
    fireEvent.pointerUp(box, { button: 0, pointerId: 9 })
    fireEvent.click(box)
    expect(document.querySelector('[data-outline="picked"]')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    fireEvent.pointerDown(cover, { button: 0, pointerId: 2, clientX: 700, clientY: 200 })
    fireEvent.pointerMove(cover, { pointerId: 2, clientX: 740, clientY: 220 })
    fireEvent.pointerMove(cover, { pointerId: 2, clientX: 780, clientY: 260 })
    fireEvent.pointerUp(cover, { pointerId: 2, clientX: 780, clientY: 260 })

    fireEvent.click(screen.getByRole('button', { name: 'Ask the agent' }))
    const card = await screen.findByRole('dialog', { name: 'Ask the agent' })
    expect(card.textContent).toContain('button · Pay')
    expect(card.textContent).toContain('dark')
    expect(card.textContent).toContain('To Cart page design')
    fireEvent.change(screen.getByRole('textbox', { name: 'What to change' }), { target: { value: 'Make it green' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const sent = onSend.mock.calls[0]![0] as { kind: string; board: string; text: string; state: string; element: object; marks: Array<{ kind: string; points: unknown[] }> }
    expect([sent.kind, sent.board, sent.text, sent.state]).toEqual(['ask', 'a.html', 'Make it green', 'dark'])
    expect(sent.element).toEqual(element)
    expect(sent.marks).toHaveLength(1)
    expect(sent.marks[0]!.kind).toBe('pen')
    expect(sent.marks[0]!.points.length).toBeGreaterThanOrEqual(2)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Select' }).getAttribute('aria-pressed')).toBe('true')
  })

  test('a sticky note goes as a note, for people', async () => {
    const { onSend } = markUp()
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Sticky note: for people, it wakes nobody' }))
    fireEvent.pointerDown(document.querySelector('[data-board-cover="today.html"]')!, { button: 0, pointerId: 1, clientX: 200, clientY: 200 })
    const card = await screen.findByRole('dialog', { name: 'Sticky note' })
    fireEvent.change(card.querySelector('textarea')!, { target: { value: 'Ask legal' } })
    fireEvent.click(screen.getByRole('button', { name: 'Keep the note' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0]![0]).toMatchObject({ kind: 'note', board: 'today.html', text: 'Ask legal', marks: [] })
  })

  test('a sticky note goes anywhere: beside the boards, on the canvas, by its own pixels', async () => {
    const { onSend } = markUp()
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Sticky note: for people, it wakes nobody' }))
    const canvas = screen.getByRole('application')
    // The top left corner: room the fit leaves around the boards, no board under it.
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    const card = await screen.findByRole('dialog', { name: 'Sticky note' })
    expect(card.textContent).toContain('On the canvas')
    fireEvent.change(card.querySelector('textarea')!, { target: { value: 'Room for a fourth' } })
    fireEvent.click(screen.getByRole('button', { name: 'Keep the note' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const sent = onSend.mock.calls[0]![0] as { kind: string; board?: string; at: [number, number] }
    expect(sent.kind).toBe('note')
    expect(sent.board).toBeUndefined()
    // Left of and above the first board, which stands at 0, 0.
    expect(sent.at[0]).toBeLessThan(0)
    expect(sent.at[1]).toBeLessThan(0)
  })

  test('a note on the canvas is a pin there', async () => {
    markUp([{ id: 'c1', kind: 'note', at: [-100, -100], marks: [], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Room for a fourth', replies: [] }])
    expect(await screen.findByRole('button', { name: /^Comment 1: Room for a fourth/ })).toBeTruthy()
  })

  test("a comment's marks stay on its board, faint, and clear while its pin is pointed at or it is open", async () => {
    const marked: Comment = { id: 'c1', kind: 'ask', board: 'a.html', at: [100, 100], marks: [{ kind: 'box', colour: '#e5484d', from: [10, 10], to: [200, 120] }], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Make it green', replies: [] }
    const elsewhere: Comment = { ...marked, id: 'c2', state: 'dark', text: 'In the dark' }
    markUp([marked, elsewhere])
    const pin = await screen.findByRole('button', { name: /^Comment 1: Make it green/ })
    const marks = () => document.querySelector('[data-marks="c1"]')!
    expect(marks().getAttribute('opacity')).toBe('0.3')
    expect(document.querySelector('[data-marks="c2"]'), 'made in another view of the board: not drawn over this one').toBeNull()
    fireEvent.pointerEnter(pin)
    expect(marks().getAttribute('opacity')).toBe('1')
    fireEvent.pointerLeave(pin)
    expect(marks().getAttribute('opacity')).toBe('0.3')
  })

  test('the comment open is closed by Escape, or a click beside the boards', async () => {
    const onFocus = vi.fn()
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" focused="c1" onFocus={onFocus} onSend={vi.fn()} />, host)
    const canvas = await screen.findByRole('application')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
    onFocus.mockClear()
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
  })

  test('a comment pointed at beside the canvas has its marks drawn clearly', async () => {
    const marked: Comment = { id: 'c1', kind: 'ask', board: 'a.html', at: [100, 100], marks: [{ kind: 'box', colour: '#e5484d', from: [10, 10], to: [200, 120] }], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Make it green', replies: [] }
    markUp([marked], 'c1')
    await screen.findByRole('button', { name: /^Comment 1/ })
    expect(document.querySelector('[data-marks="c1"]')!.getAttribute('opacity')).toBe('1')
  })

  test('no browser tooltip on a board: resting on it, its title says it can be used, in muted words', async () => {
    markUp()
    await screen.findByTitle('A · Side')
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    expect(document.querySelectorAll('[data-board-cover][title]')).toHaveLength(0)
    fireEvent.pointerEnter(cover)
    expect(document.querySelector('[data-use-hint]'), 'not at once').toBeNull()
    expect(await screen.findByText('· Double-click to use it', {}, { timeout: 2000 })).toBeTruthy()
    fireEvent.pointerLeave(cover)
    expect(document.querySelector('[data-use-hint]')).toBeNull()
    fireEvent.doubleClick(cover)
    expect(screen.getByText('· In use: Esc to leave')).toBeTruthy()
  })

  test('a comment is a pin on its board, and an answer owed shows on it', async () => {
    const comment: Comment = { id: 'c1', kind: 'ask', board: 'a.html', at: [100, 100], marks: [], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Make it green', replies: [] }
    markUp([comment])
    const pin = await screen.findByRole('button', { name: /^Comment 1: Make it green/ })
    expect(pin.getAttribute('data-owed')).toBe('true')
  })
})
