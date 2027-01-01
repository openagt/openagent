import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { DesignCanvas, type HandWritten } from './DesignCanvas.js'
import { DELETE_KEY, withMod } from './lib/keys.js'
import { forgetFontSheets } from './lib/fonts.js'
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
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  forgetFontSheets()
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
    // Fitted at 34% (904 / 2680): React Flow's dots, every 20 of the canvas times the zoom, 6.7px apart, mostly faded out.
    const pattern = document.querySelector('pattern')!
    expect(Number(pattern.getAttribute('width'))).toBeCloseTo((20 * 904) / 2680, 3)
    expect(Number(pattern.querySelector('circle')!.getAttribute('r'))).toBeCloseTo((20 * 904) / 2680 / 40, 3)
    // 2680 wide in 1000, 48 around it.
    expect(screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent).toBe('34%')
  })

  test('− and + zoom, the percent goes to 100%, Fit fits again, and Ctrl + the wheel zooms where the wheel alone pans', async () => {
    show()
    const percent = await screen.findByRole('button', { name: /^Zoom \d+%/ })
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(percent.textContent).toBe('42%')
    fireEvent.click(percent)
    expect(percent.textContent).toBe('100%')
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    expect(percent.textContent).toBe('34%')
    const canvas = screen.getByRole('application')
    const world = () => (canvas.querySelector(':scope > .origin-top-left') as HTMLElement).style.transform
    const before = world()
    act(() => void canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 500, clientY: 300, bubbles: true, cancelable: true })))
    expect(percent.textContent).toBe('34%')
    expect(world()).not.toBe(before)
    act(() => void canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: 500, clientY: 300, bubbles: true, cancelable: true })))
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

describe('a board its design lists and nobody wrote yet', () => {
  const canvas = (written: Record<string, string>, writing?: string) => <DesignCanvas design={DESIGN} written={written} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" writing={writing} />
  const host = () => designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
  const unwritten = () => [...document.querySelectorAll<HTMLElement>('[data-unwritten]')]

  test('is a grey board of its size at once; its session at work, "Writing <title>…", the words alive, each board to come saying so, the one written now ringed; written, its page takes its place', async () => {
    const { rerender } = renderWithHost(canvas({}, 'today.html'), host())
    await waitFor(() => expect(unwritten()).toHaveLength(2))
    expect(unwritten().map(board => board.textContent)).toEqual(['Writing Today…', 'Writing A · Side…'])
    const [today] = unwritten()
    expect([today!.style.width, today!.style.height]).toEqual(['1280px', '800px'])
    expect(today!.className).toContain('bg-muted')
    // Its words in the board's own pixels, small print at least on the screen: 11 at the 34% it is fitted at.
    expect(Number.parseFloat(today!.style.fontSize) * (904 / 2680)).toBeCloseTo(11, 3)
    expect(within(today!).getByRole('status').className, 'the motion that says it is alive').toContain('text-shimmer')
    expect(document.querySelector('iframe'), 'no page to draw yet').toBeNull()
    expect(document.querySelector('[data-board-cover="today.html"]')!.className).toContain('ring-info')
    expect(document.querySelector('[data-board-cover="a.html"]')!.className).not.toContain('ring-info')
    // The first is written: its page is drawn, the next is being written.
    rerender(canvas({ 'today.html': '1' }, 'a.html'))
    expect(await screen.findByTitle('Today')).toBeTruthy()
    expect(unwritten().map(board => board.textContent)).toEqual(['Writing A · Side…'])
  })

  test('its session not at work, it says "Not written yet", plainly: nothing moves', async () => {
    renderWithHost(canvas({ 'today.html': '1' }), host())
    await screen.findByTitle('Today')
    expect(unwritten().map(board => [board.dataset['unwritten'], board.textContent])).toEqual([['waiting', 'Not written yet']])
    expect(unwritten()[0]!.querySelector('.text-shimmer, .animate-spin, .animate-pulse')).toBeNull()
  })

  test('shown alone, it is the same grey board', async () => {
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" writing="a.html" start={{ board: 'a.html' }} />, host())
    await waitFor(() => expect(unwritten().map(board => board.textContent)).toEqual(['Writing A · Side…']))
    expect(unwritten()[0]!.closest('[data-board-alone]')).toBeTruthy()
  })
})

describe("a board whose page is on its way", () => {
  const skeletons = () => [...document.querySelectorAll<HTMLElement>('[data-board-skeleton]')]

  test('is a light skeleton from the start, until its frame says its page is there, before its fonts and pictures have come; one not written yet has none; a page drawn again shows none', async () => {
    // The board's file is read only when the test says: the wait a slow network makes.
    let answer: (read: { html: string }) => void = () => {}
    const host = designsHost((name, input) => (name === 'board' && input['file'] === 'today.html' ? new Promise<{ html: string }>(done => (answer = done)) : null))
    const canvas = (stamp: string) => <DesignCanvas design={DESIGN} written={{ 'today.html': stamp }} at={{ projectId: 'p', folder: '2026-12-11_wait' }} fitKey="wait" />
    // jsdom says a frame has loaded as soon as it is there: held back here, as a browser still loading a page's fonts.
    const held = (event: Event) => event.stopImmediatePropagation()
    document.addEventListener('load', held, true)
    onTestFinished(() => document.removeEventListener('load', held, true))
    const { rerender } = renderWithHost(canvas('1'), host)
    await waitFor(() => expect(skeletons()).toHaveLength(1))
    const [skeleton] = skeletons()
    expect(skeleton!.className, 'light, as a board is: no dark box').toContain('bg-white')
    expect(skeleton!.className, 'a press goes to what is under it').toContain('pointer-events-none')
    expect(skeleton!.querySelector('.animate-skeleton')).toBeTruthy()
    expect(document.querySelector('[data-unwritten]')!.parentElement!.querySelector('[data-board-skeleton]'), 'a board not written yet waits for no page').toBeNull()
    // Read, its frame is there and still loading: the skeleton stays over it.
    await act(async () => answer({ html: '<p>today</p>' }))
    const frame = await screen.findByTitle<HTMLIFrameElement>('Today')
    await new Promise(done => setTimeout(done, 30))
    expect(skeletons()).toHaveLength(1)
    // A word from another window is not its page.
    fireEvent(window, new MessageEvent('message', { data: { designs: 'size' }, source: window }))
    expect(skeletons()).toHaveLength(1)
    // Its bridge's first word, as its page ends: there, though it has not loaded yet.
    fireEvent(window, new MessageEvent('message', { data: { designs: 'size', width: 1280, height: 800 }, source: frame.contentWindow }))
    expect(skeletons()).toHaveLength(0)
    // Rewritten: the page it had stays until the new one is drawn.
    rerender(canvas('2'))
    expect(skeletons()).toHaveLength(0)
  })

  test('a frame that has loaded shows its page, whatever it said', async () => {
    // jsdom's own load is held back until the test says so.
    let loading = true
    const held = (event: Event) => loading && event.stopImmediatePropagation()
    document.addEventListener('load', held, true)
    onTestFinished(() => document.removeEventListener('load', held, true))
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1' }} at={{ projectId: 'p', folder: '2026-12-11_load' }} fitKey="load" />, host)
    const frame = await screen.findByTitle('Today')
    await new Promise(done => setTimeout(done, 30))
    expect(skeletons()).toHaveLength(1)
    loading = false
    fireEvent.load(frame)
    expect(skeletons()).toHaveLength(0)
  })

  test("its web fonts' stylesheet is read by the page, once for all the boards, and its rules are in each board: no board waits for a stylesheet of its own", async () => {
    const SHEET = 'https://fonts.googleapis.com/css2?family=Inter&display=swap'
    const asked = vi.fn(async (_href: string) => new Response('@font-face{font-family:Inter}'))
    vi.stubGlobal('fetch', asked)
    const host = designsHost((name, input) => (name === 'board' ? { html: `<link rel="stylesheet" href="${SHEET}"><p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '1' }} at={{ projectId: 'p', folder: '2026-12-11_fonts' }} fitKey="fonts" />, host)
    const frames = [await screen.findByTitle<HTMLIFrameElement>('Today'), await screen.findByTitle<HTMLIFrameElement>('A · Side')]
    for (const frame of frames) {
      expect(frame.srcdoc).toContain('<style data-designs-fonts>@font-face{font-family:Inter}</style>')
      expect(frame.srcdoc).not.toContain('fonts.googleapis.com')
    }
    expect(asked.mock.calls.map(call => call[0])).toEqual([SHEET])
  })
})

describe('a board that comes while the canvas is open', () => {
  const board = (file: string, x: number) => ({ file, title: file, x, y: 0, w: 1280, h: 800 })
  const canvas = (...more: Array<ReturnType<typeof board>>) => <DesignCanvas design={{ ...DESIGN, boards: [...DESIGN.boards, ...more] }} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" />
  const host = () => designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
  const pill = () => document.querySelector<HTMLElement>('[data-new-boards]')
  const percent = () => screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent

  test('the view not moved, the canvas fits it in: nothing to say', async () => {
    const { rerender } = renderWithHost(canvas(), host())
    await screen.findByTitle('A · Side')
    expect(pill(), 'the boards it opens with are no news').toBeNull()
    rerender(canvas(board('b.html', 2800)))
    await waitFor(() => expect(percent()).toBe('22%'))
    expect(pill()).toBeNull()
  })

  test('the view moved, it stays where it is: out of it, "1 new" says so, its arrow the way, and goes to the board; ✕ lets it be', async () => {
    const { rerender } = renderWithHost(canvas(), host())
    await screen.findByTitle('A · Side')
    const app = screen.getByRole('application')
    const world = () => (app.querySelector(':scope > .origin-top-left') as HTMLElement).style.transform
    // Zoomed in on the first board: the person's own view.
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    const mine = world()
    rerender(canvas(board('b.html', 2800)))
    await waitFor(() => expect(pill()).toBeTruthy())
    expect(world(), 'the view is kept').toBe(mine)
    expect(pill()!.textContent).toBe('1 new')
    expect(pill()!.className, 'as the pill of comments out of view').toContain('rounded-full bg-card text-xs shadow-md ring-1 ring-hairline')
    // A second one: counted with it.
    rerender(canvas(board('b.html', 2800), board('c.html', 4200)))
    const go = await screen.findByRole('button', { name: '2 new boards: go to them' })
    expect(go.querySelector('.lucide-arrow-right'), 'they are at the right').toBeTruthy()
    fireEvent.click(go)
    expect(pill()).toBeNull()
    // Both in view: 2680 wide (2800 to 5480) fitted in 1000, as the two it opened with were.
    expect(percent()).toBe('34%')
    expect(world()).toBe(`translate(${48 - 2800 * (904 / 2680)}px, ${(600 - 68 - 100 - 800 * (904 / 2680)) / 2 + 68}px) scale(${904 / 2680})`)

    // Another one, out of this view: ✕ lets it be, and the view stays.
    const there = world()
    rerender(canvas(board('b.html', 2800), board('c.html', 4200), board('d.html', -3000)))
    const again = await screen.findByRole('button', { name: '1 new board: go to it' })
    expect(again.querySelector('.lucide-arrow-left'), 'at the left').toBeTruthy()
    fireEvent.click(within(pill()!).getByRole('button', { name: 'Dismiss' }))
    expect(pill()).toBeNull()
    expect(world()).toBe(there)
  })

  test('one the person comes to see by themselves is seen: no word of it, then or later', async () => {
    const { rerender } = renderWithHost(canvas(), host())
    await screen.findByTitle('A · Side')
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    rerender(canvas(board('b.html', 2800)))
    await waitFor(() => expect(pill()).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    await waitFor(() => expect(pill()).toBeNull())
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(pill()).toBeNull()
  })
})

describe('marking a board up', () => {
  // jsdom has neither: a drawing holds the pointer, and a menu closing waits on its animations.
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = () => {}
    Element.prototype.getAnimations ??= () => []
  })

  function markUp(comments: Comment[] = [], lit?: string) {
    const onSend = vi.fn(async (comment: object) => ({ ok: true as const, comment: { id: 'c1', ...comment } as unknown as Comment, session: 'session-1' }))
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

  test('the tools sit at the foot beside the zoom; Ask the agent opens a bar over them, "Describe a change": with nothing picked, Enter asks about the whole design; Escape closes it', async () => {
    const { onSend } = markUp()
    const tools = await screen.findByRole('toolbar', { name: 'Tools' })
    for (const name of ['Select', 'Hand', 'Pen', 'Shapes', 'Sticky note: not sent to the agent', 'Comment: click an element, or drag to draw', 'Ask the agent', 'Zoom out', 'Fit']) expect(within(tools).getByRole('button', { name })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Select' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(tools).getByRole('button', { name: 'Ask the agent' }))
    const bar = await screen.findByRole('region', { name: 'Ask the agent' })
    expect(within(tools).getByRole('button', { name: 'Ask the agent' }).getAttribute('aria-pressed')).toBe('true')
    const words = within(bar).getByRole('textbox', { name: 'Describe a change' })
    expect(words.getAttribute('placeholder')).toBe('Describe a change')
    expect(document.activeElement, 'typed in at once').toBe(words)
    expect(bar.textContent).toContain('About the whole design')
    // Escape closes it, and the keyboard is the canvas's again; what was typed is there when it is opened again.
    fireEvent.change(words, { target: { value: 'Use the brand' } })
    fireEvent.keyDown(words, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Ask the agent' })).toBeNull()
    fireEvent.click(within(tools).getByRole('button', { name: 'Ask the agent' }))
    const again = within(await screen.findByRole('region', { name: 'Ask the agent' })).getByRole('textbox', { name: 'Describe a change' }) as HTMLTextAreaElement
    expect(again.value).toBe('Use the brand')
    fireEvent.change(again, { target: { value: 'Use the brand green everywhere' } })
    fireEvent.keyDown(again, { key: 'Enter' })
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    // The ask is of the design; it is kept with the picked board, which the agent's picture is of.
    expect(onSend.mock.calls[0]![0]).toMatchObject({ kind: 'ask', board: 'a.html', text: 'Use the brand green everywhere', whole: true, marks: [] })
    expect((onSend.mock.calls[0]![0] as { element?: object }).element).toBeUndefined()
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Ask the agent' }), 'sent: the bar is gone').toBeNull())
    fireEvent.click(within(tools).getByRole('button', { name: 'Ask the agent' }))
    expect(((await screen.findByRole('textbox', { name: 'Describe a change' })) as HTMLTextAreaElement).value, 'sent: nothing is left of it').toBe('')
  })

  test("the bar's pointer button points at one element first: the next click on a board picks it, the bar names it, and the ask is about it", async () => {
    const { onSend } = markUp()
    await answering('A · Side', { selector: 'main > h1', label: 'h1 · Your cart', rect: [40, 40, 200, 32] })
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Ask the agent' }))
    const bar = await screen.findByRole('region', { name: 'Ask the agent' })
    const point = within(bar).getByRole('button', { name: 'Point at an element' })
    fireEvent.click(point)
    expect(point.getAttribute('aria-pressed')).toBe('true')
    expect(bar.textContent).toContain('Click an element on a board…')
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    fireEvent.pointerDown(cover, { button: 0, pointerId: 5, clientX: 700, clientY: 200 })
    fireEvent.pointerUp(cover, { pointerId: 5, clientX: 700, clientY: 200 })
    fireEvent.click(cover, { clientX: 700, clientY: 200 })
    await waitFor(() => expect(bar.querySelector('[data-ask-about]')?.textContent).toBe('h1 · Your cart'))
    expect(point.getAttribute('aria-pressed'), 'pointed: over').toBe('false')
    const words = within(bar).getByRole('textbox', { name: 'Describe a change' })
    await waitFor(() => expect(document.activeElement, 'the words are typed next').toBe(words))
    fireEvent.change(words, { target: { value: 'Bigger' } })
    fireEvent.click(within(bar).getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const sent = onSend.mock.calls[0]![0] as { kind: string; board: string; text: string; element?: { selector: string }; whole?: boolean }
    expect([sent.kind, sent.board, sent.text, sent.element?.selector, sent.whole]).toEqual(['ask', 'a.html', 'Bigger', 'main > h1', undefined])
  })

  test('the bar lists the earlier requests of the design, each with how it was answered and its Undo', async () => {
    const asked: Comment = { id: 'c9', kind: 'ask', board: 'a.html', at: [10, 10], marks: [], by: { name: 'Ana' }, made: '2026-12-11T10:00:00.000Z', text: 'Make the total bold', kept: 'comments/c9/0', replies: [{ by: { name: 'Agent' }, at: '2026-12-11T10:01:00.000Z', text: 'The total is bold now.', agent: true, changed: ['a.html'] }] }
    const onUndo = vi.fn(async () => ({ ok: true as const }))
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    const onFocus = vi.fn()
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" comments={[asked]} onSend={vi.fn()} onFocus={onFocus} presses={() => ({ onUndo, onRethink: vi.fn(), onResolve: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() })} />, host)
    fireEvent.click(within(await screen.findByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Ask the agent' }))
    const bar = await screen.findByRole('region', { name: 'Ask the agent' })
    expect(within(bar).queryByRole('list', { name: 'Earlier requests' }), 'closed until asked for').toBeNull()
    fireEvent.click(within(bar).getByRole('button', { name: /Earlier requests · 1/ }))
    const list = within(bar).getByRole('list', { name: 'Earlier requests' })
    expect(list.textContent).toContain('Make the total bold')
    expect(list.textContent).toContain('The total is bold now.')
    fireEvent.click(within(list).getByRole('button', { name: /Undo/ }))
    await waitFor(() => expect(onUndo).toHaveBeenCalled())
  })

  test('an earlier request the agent did not answer spins only while it is on its way or the agent works; else it says so, and Ask again asks it in its thread', async () => {
    const owed: Comment = { id: 'c8', kind: 'ask', board: 'a.html', at: [10, 10], marks: [], by: { name: 'Ana' }, made: '2026-12-11T10:00:00.000Z', text: 'And bigger', kept: 'comments/c8/0', replies: [] }
    const onReply = vi.fn(async () => ({ ok: true as const, comment: owed }))
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    const canvas = (work?: { name: string; waking?: true; stop: () => Promise<{ ok: true }> }) => (
      <DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" comments={[owed]} onSend={vi.fn()} onReply={onReply} work={work} />
    )
    const { rerender } = renderWithHost(canvas(), host)
    fireEvent.click(within(await screen.findByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Ask the agent' }))
    const bar = await screen.findByRole('region', { name: 'Ask the agent' })
    fireEvent.click(within(bar).getByRole('button', { name: /Earlier requests · 1/ }))
    const list = within(bar).getByRole('list', { name: 'Earlier requests' })
    expect(list.textContent).toContain('Not answered')
    expect(list.querySelector('.animate-spin'), 'nothing spins: nobody is at work on it').toBeNull()
    fireEvent.click(within(list).getByRole('button', { name: 'Ask again' }))
    await waitFor(() => expect(onReply).toHaveBeenCalledWith('c8', 'And bigger'))
    // Asked again, it is on its way while its session wakes, then the agent is at work on it.
    rerender(canvas({ name: 'Cart session', waking: true, stop: async () => ({ ok: true }) }))
    expect(list.textContent).toContain('Sending…')
    expect(within(list).queryByRole('button', { name: 'Ask again' })).toBeNull()
    rerender(canvas({ name: 'Cart session', stop: async () => ({ ok: true }) }))
    expect(list.textContent).toContain('Working…')
    expect(list.querySelector('.animate-spin')).not.toBeNull()
    expect(within(list).queryByRole('button', { name: 'Ask again' })).toBeNull()
  })

  /** A stroke of the pen over board A, from one point to another. */
  const stroke = (cover: Element, id: number, from: [number, number], to: [number, number]) => {
    fireEvent.pointerDown(cover, { button: 0, pointerId: id, clientX: from[0], clientY: from[1] })
    fireEvent.pointerMove(cover, { pointerId: id, clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2 })
    fireEvent.pointerMove(cover, { pointerId: id, clientX: to[0], clientY: to[1] })
    fireEvent.pointerUp(cover, { pointerId: id, clientX: to[0], clientY: to[1] })
  }

  test('the pen: a bar over the toolbar for its colour and width; a stroke stays selected, its bar over it; the bubble opens the box beside it; checked, it asks the agent', async () => {
    const { onSend, onState } = markUp()
    const say = await answering('A · Side', null)
    say({ designs: 'state', state: 'dark' })
    expect(onState).toHaveBeenCalledWith('a.html', 'dark')
    expect(screen.queryByRole('toolbar', { name: 'Drawing' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    const options = screen.getByRole('toolbar', { name: 'Drawing' })
    expect(within(options).getByRole('radio', { name: '2 px' }).getAttribute('aria-checked'), 'thin, unless another is picked').toBe('true')
    // Red unless another is picked: a grey is lost on the dark canvas, or on the light one.
    await openMenu(within(options).getByRole('button', { name: 'Colour: Red' }))
    expect((await screen.findAllByRole('menuitemradio')).map(item => item.textContent)).toEqual(['Red', 'Orange', 'Yellow', 'Green', 'Teal', 'Blue', 'Purple', 'Pink', 'Grey', 'Stone'])
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Blue/ }))
    fireEvent.click(within(options).getByRole('radio', { name: '8 px' }))

    const cover = document.querySelector('[data-board-cover="a.html"]')!
    stroke(cover, 2, [700, 200], [780, 260])
    const bar = await screen.findByRole('toolbar', { name: 'Actions for the drawing' })
    expect(document.querySelector('[data-drawn][data-selected="true"]')).toBeTruthy()
    fireEvent.click(within(bar).getByRole('button', { name: 'Comment' }))
    const card = await screen.findByRole('dialog', { name: 'Comment' })
    expect(card.textContent, 'no chips of what it is about').toBe('@agentAsk the agent')
    expect((within(card).getByRole('checkbox', { name: /Ask the agent/ }) as HTMLInputElement).checked).toBe(true)
    const words = within(card).getByRole('textbox', { name: 'Your comment' })
    fireEvent.change(words, { target: { value: 'Make it green' } })
    fireEvent.keyDown(words, { key: 'Enter' })
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const sent = onSend.mock.calls[0]![0] as { kind: string; board: string; text: string; state: string; element?: object; marks: Array<{ kind: string; colour: string; width: number; points: unknown[] }> }
    expect([sent.kind, sent.board, sent.text, sent.state, sent.element]).toEqual(['ask', 'a.html', 'Make it green', 'dark', undefined])
    expect(sent.marks).toHaveLength(1)
    expect([sent.marks[0]!.kind, sent.marks[0]!.colour]).toEqual(['pen', '#3b82f6'])
    // As wide as it looks on the screen, whatever the zoom.
    expect(sent.marks[0]!.width).toBe(8)
    expect(sent.marks[0]!.points.length).toBeGreaterThanOrEqual(2)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.querySelector('[data-drawn]'), 'what was drawn stays: it went with the comment').toBeTruthy()
  })

  test('a stroke of the pen ends where the pointer is let go, however fast it was drawn', async () => {
    markUp()
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    // The moves and the release come before the page is drawn again, as a quick drag's do.
    act(() => {
      fireEvent.pointerDown(cover, { button: 0, pointerId: 2, clientX: 700, clientY: 200 })
      fireEvent.pointerMove(cover, { pointerId: 2, clientX: 740, clientY: 220 })
      fireEvent.pointerMove(cover, { pointerId: 2, clientX: 790, clientY: 240 })
      fireEvent.pointerUp(cover, { pointerId: 2, clientX: 850, clientY: 260 })
    })
    const over = document.querySelector('[data-marks-over="a.html"]')!
    const [left, top, scale] = /translate\(([\d.-]+) ([\d.-]+)\) scale\(([\d.-]+)\)/.exec(over.getAttribute('transform')!)!.slice(1).map(Number) as [number, number, number]
    const points = over.querySelector('[data-drawn] path')!.getAttribute('d')!.slice(1).split(' L').map(point => point.split(',').map(Number))
    expect(points, 'where it went down, each move, and where it was let go').toHaveLength(4)
    expect(points.at(-1)).toEqual([Math.round((850 - left) / scale), Math.round((260 - top) / scale)])
    // Beside the boards, on the canvas, the same.
    const canvas = screen.getByRole('application')
    act(() => {
      fireEvent.pointerDown(canvas, { button: 0, pointerId: 3, clientX: 20, clientY: 500 })
      fireEvent.pointerMove(canvas, { pointerId: 3, clientX: 50, clientY: 520 })
      fireEvent.pointerUp(canvas, { pointerId: 3, clientX: 90, clientY: 560 })
    })
    const beside = document.querySelector('[data-marks-over=""]')!
    const [x, y, zoom] = /translate\(([\d.-]+) ([\d.-]+)\) scale\(([\d.-]+)\)/.exec(beside.getAttribute('transform')!)!.slice(1).map(Number) as [number, number, number]
    const drawn = beside.querySelector('[data-drawn] path')!.getAttribute('d')!.slice(1).split(' L').map(point => point.split(',').map(Number))
    expect(drawn.at(-1)).toEqual([Math.round((90 - x) / zoom), Math.round((560 - y) / zoom)])
  })

  test("a drawing's bar: its colour, width and line, delete; ⌘Z and ⇧⌘Z undo and redo each; Escape lets it go, and Select takes it again", async () => {
    markUp()
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    stroke(cover, 2, [700, 200], [780, 260])
    const bar = await screen.findByRole('toolbar', { name: 'Actions for the drawing' })
    const path = () => document.querySelector('[data-drawn] path')
    // 2 on the screen, drawn at the canvas's zoom: wider in the board's pixels.
    const scale = 904 / 2680
    expect(Number(path()!.getAttribute('stroke-width'))).toBeCloseTo(2 / scale, 3)
    expect(path()!.getAttribute('stroke'), 'red, unless another is picked: clear on the canvas, dark or light').toBe('#e5484d')
    await openMenu(within(bar).getByRole('button', { name: 'Colour: Red' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Orange/ }))
    await waitFor(() => expect(path()!.getAttribute('stroke')).toBe('#f76b15'))
    expect(within(screen.getByRole('toolbar', { name: 'Drawing' })).getByRole('button', { name: 'Colour: Orange' }), 'the pen draws in it from now on').toBeTruthy()
    await openMenu(within(bar).getByRole('button', { name: 'Stroke: Solid, 2 px' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Dotted/ }))
    await waitFor(() => expect(path()!.getAttribute('stroke-dasharray')).toMatch(/^0 /))
    await openMenu(within(bar).getByRole('button', { name: 'Stroke: Dotted, 2 px' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^4 px/ }))
    const thick = String(4 / scale)
    await waitFor(() => expect(path()!.getAttribute('stroke-width')).toBe(thick))
    fireEvent.keyDown(window, { key: 'z', metaKey: true })
    expect(path()!.getAttribute('stroke-width'), 'undone').not.toBe(thick)
    expect(path()!.getAttribute('stroke-dasharray'), 'one change undone, not the one before').toMatch(/^0 /)
    fireEvent.keyDown(window, { key: 'z', metaKey: true, shiftKey: true })
    expect(path()!.getAttribute('stroke-width'), 'done again').toBe(thick)

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('toolbar', { name: 'Actions for the drawing' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.pointerDown(document.querySelector('[data-drawn] > g:last-child')!, { button: 0, pointerId: 3 })
    fireEvent.pointerUp(screen.getByRole('application'), { pointerId: 3 })
    fireEvent.click(within(await screen.findByRole('toolbar', { name: 'Actions for the drawing' })).getByRole('button', { name: 'Delete' }))
    expect(document.querySelector('[data-drawn]')).toBeNull()
    expect(screen.queryByRole('toolbar', { name: 'Actions for the drawing' })).toBeNull()
    fireEvent.keyDown(window, { key: 'z', metaKey: true })
    expect(document.querySelector('[data-drawn]'), 'the delete undone').toBeTruthy()
    // Backspace deletes the drawing selected too.
    fireEvent.pointerDown(document.querySelector('[data-drawn] > g:last-child')!, { button: 0, pointerId: 4 })
    fireEvent.pointerUp(screen.getByRole('application'), { pointerId: 4 })
    await screen.findByRole('toolbar', { name: 'Actions for the drawing' })
    fireEvent.keyDown(window, { key: 'Backspace' })
    expect(document.querySelector('[data-drawn]')).toBeNull()
  })

  test('a drawing’s bar stands over it, else under it, never over a board’s title', async () => {
    markUp()
    await screen.findByTitle('A · Side')
    const top = Number.parseFloat(document.querySelector<HTMLElement>('[data-board-title="a.html"]')!.style.top)
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    stroke(cover, 2, [700, top + 250], [780, top + 260])
    const bar = () => screen.getByRole('toolbar', { name: 'Actions for the drawing' })
    await screen.findByRole('toolbar', { name: 'Actions for the drawing' })
    expect(Number.parseFloat(bar().style.top), 'over it').toBeLessThan(top + 250)
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    // Just under the board's title: over it, its bar would cover the title.
    stroke(cover, 3, [700, top + 24], [780, top + 30])
    await waitFor(() => expect(Number.parseFloat(bar().style.top), 'under it').toBeGreaterThan(top + 30))
  })

  test('the pen draws beside the boards too, on the canvas; its comment is a note on the canvas, what was drawn going with it', async () => {
    const { onSend } = markUp()
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    stroke(screen.getByRole('application'), 2, [20, 500], [90, 560])
    expect(document.querySelector('[data-marks-over=""] [data-drawn]'), 'in the canvas’s pixels, on no board').toBeTruthy()
    expect(document.querySelector('[data-marks-over="a.html"]')).toBeNull()
    const bar = await screen.findByRole('toolbar', { name: 'Actions for the drawing' })
    fireEvent.click(within(bar).getByRole('button', { name: 'Comment' }))
    const card = await screen.findByRole('dialog', { name: 'Comment' })
    fireEvent.change(within(card).getByRole('textbox'), { target: { value: 'Room for a fourth here' } })
    fireEvent.keyDown(within(card).getByRole('textbox'), { key: 'Enter' })
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const sent = onSend.mock.calls[0]![0] as { kind: string; board?: string; marks: unknown[] }
    expect([sent.kind, sent.board, sent.marks.length]).toEqual(['note', undefined, 1])
  })

  test('a shape drawn, the tool is Select; dragged, a drawing moves, a line by its ends and its bend; a drag is one step of undo', async () => {
    markUp()
    await screen.findByTitle('A · Side')
    const canvas = screen.getByRole('application')
    await openMenu(screen.getByRole('button', { name: 'Shapes' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Line/ }))
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    stroke(cover, 2, [700, 200], [800, 200])
    expect(screen.getByRole('button', { name: 'Select' }).getAttribute('aria-pressed')).toBe('true')
    const d = () => document.querySelector('[data-drawn] path')!.getAttribute('d')!
    const drawn = d()
    expect(drawn).not.toContain('Q')
    const drag = (from: Element, id: number, [x, y]: [number, number], [dx, dy]: [number, number]) => {
      fireEvent.pointerDown(from, { button: 0, pointerId: id, clientX: x, clientY: y })
      fireEvent.pointerMove(canvas, { pointerId: id, clientX: x + dx / 2, clientY: y + dy / 2 })
      fireEvent.pointerMove(canvas, { pointerId: id, clientX: x + dx, clientY: y + dy })
      fireEvent.pointerUp(canvas, { pointerId: id, clientX: x + dx, clientY: y + dy })
    }
    // Bent by its middle.
    drag(document.querySelector('[data-mark-handle="bend"]')!, 4, [750, 200], [0, 60])
    await waitFor(() => expect(d()).toContain('Q'))
    fireEvent.keyDown(window, { key: 'z', metaKey: true })
    expect(d(), 'the whole drag undone at once').toBe(drawn)
    // An end moved, then all of it.
    drag(document.querySelector('[data-mark-handle="to"]')!, 5, [800, 200], [0, 40])
    await waitFor(() => expect(d()).not.toBe(drawn))
    const start = (path: string) => path.match(/^M(-?[\d.]+),(-?[\d.]+)/)!.slice(1).map(Number)
    expect(start(d()), 'its other end stays').toEqual(start(drawn))
    drag(document.querySelector('[data-drawn] > g:last-child')!, 6, [710, 202], [30, 0])
    await waitFor(() => expect(start(d())[0]).toBeGreaterThan(start(drawn)[0]!))
  })

  test('an element picked has handles and the bar; its bubble opens the box on it, what was drawn on its board going with it; unchecked, a note', async () => {
    const { onSend } = markUp()
    const element = { label: 'button · Pay', selector: 'button#pay', rect: { x: 10, y: 20, w: 100, h: 40 } }
    await answering('A · Side', element)
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    stroke(cover, 2, [700, 200], [780, 260])
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.pointerDown(cover, { button: 0, pointerId: 1, clientX: 720, clientY: 230 })
    fireEvent.pointerUp(cover, { button: 0, pointerId: 1, clientX: 720, clientY: 230 })
    await waitFor(() => expect(document.querySelectorAll('[data-outline="picked"] [data-handle]')).toHaveLength(4))

    // A shape picked from its menu, drawn outside the canvas, lets go of nothing.
    await openMenu(screen.getByRole('button', { name: 'Shapes' }))
    expect((await screen.findAllByRole('menuitem')).map(item => item.textContent?.replace(/[A-Z]$/, ''))).toEqual(['Box', 'Circle', 'Line', 'Arrow'])
    const line = screen.getByRole('menuitem', { name: /Line/ })
    fireEvent.pointerDown(line, { button: 0, pointerId: 9 })
    fireEvent.pointerUp(line, { button: 0, pointerId: 9 })
    fireEvent.keyDown(line, { key: 'Escape' })
    expect(document.querySelector('[data-outline="picked"]')).toBeTruthy()

    const bar = await screen.findByRole('toolbar', { name: 'Actions for button · Pay' })
    expect(within(bar).queryByRole('button', { name: 'Delete' })).toBeNull()
    fireEvent.click(within(bar).getByRole('button', { name: 'Comment' }))
    const card = await screen.findByRole('dialog', { name: 'Comment' })
    // Its pin at the element's top right corner, its card beside it.
    const pin = document.querySelector<HTMLElement>('[data-draft-pin]')!
    const scale = 904 / 2680
    expect(Number.parseFloat(pin.style.left)).toBeCloseTo(48 + (1400 + 110) * scale, 1)
    expect(Number.parseFloat(card.style.left)).toBeGreaterThan(Number.parseFloat(pin.style.left))
    fireEvent.click(within(card).getByRole('checkbox', { name: /Ask the agent/ }))
    expect(card.querySelector('[data-agent-chip]')).toBeNull()
    fireEvent.change(within(card).getByRole('textbox'), { target: { value: 'Legal should see this' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Save the note' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0]![0]).toMatchObject({ kind: 'note', board: 'a.html', element, text: 'Legal should see this' })
    expect((onSend.mock.calls[0]![0] as { marks: unknown[] }).marks).toHaveLength(1)
  })

  test('the comment tool comments in one move: a click opens the box beside the element under it, and asks about it', async () => {
    const { onSend } = markUp()
    const element = { label: 'button · Pay', selector: 'button#pay', rect: { x: 10, y: 20, w: 100, h: 40 } }
    await answering('A · Side', element)
    fireEvent.keyDown(window, { key: 'c' })
    expect(screen.getByRole('button', { name: 'Comment: click an element, or drag to draw' }).getAttribute('aria-pressed')).toBe('true')
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    fireEvent.pointerDown(cover, { button: 0, pointerId: 1, clientX: 720, clientY: 230 })
    fireEvent.pointerUp(cover, { button: 0, pointerId: 1, clientX: 720, clientY: 230 })
    const card = await screen.findByRole('dialog', { name: 'Comment' })
    expect(document.querySelector('[data-drawn]'), 'a click draws nothing').toBeNull()
    fireEvent.change(within(card).getByRole('textbox', { name: 'Your comment' }), { target: { value: 'Make it green' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0]![0]).toMatchObject({ kind: 'ask', board: 'a.html', element, text: 'Make it green', marks: [] })
    // Sent, the tool is Select again.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Select' }).getAttribute('aria-pressed')).toBe('true'))
  })

  test('the comment tool: a drag draws, and the box opens beside what it drew; closed unsent, the drawing is taken back; sent, it goes with the comment and stays', async () => {
    const { onSend } = markUp()
    await answering('A · Side', null)
    fireEvent.click(screen.getByRole('button', { name: 'Comment: click an element, or drag to draw' }))
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    stroke(cover, 2, [700, 200], [780, 260])
    let card = await screen.findByRole('dialog', { name: 'Comment' })
    expect(document.querySelectorAll('[data-drawn]')).toHaveLength(1)
    fireEvent.keyDown(within(card).getByRole('textbox', { name: 'Your comment' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('[data-drawn]'), 'no comment, no drawing').toBeNull()

    stroke(cover, 3, [700, 300], [760, 340])
    card = await screen.findByRole('dialog', { name: 'Comment' })
    fireEvent.change(within(card).getByRole('textbox', { name: 'Your comment' }), { target: { value: 'This part' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const sent = onSend.mock.calls[0]![0] as { kind: string; marks: Array<{ kind: string }> }
    expect([sent.kind, sent.marks.map(mark => mark.kind)]).toEqual(['ask', ['pen']])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.querySelectorAll('[data-drawn]'), 'it went with the comment: it stays').toHaveLength(1)
  })

  test("the toolbar's Ask the agent is about what was drawn since the last comment", async () => {
    const { onSend } = markUp()
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    const cover = document.querySelector('[data-board-cover="a.html"]')!
    stroke(cover, 2, [700, 200], [780, 260])
    stroke(cover, 3, [700, 300], [760, 320])
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Ask the agent' }))
    const bar = await screen.findByRole('region', { name: 'Ask the agent' })
    expect(bar.querySelector('[data-ask-about]')?.textContent, 'the bar says what it is about').toBe('What is drawn on A · Side')
    fireEvent.change(within(bar).getByRole('textbox'), { target: { value: 'Both of these' } })
    fireEvent.click(within(bar).getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0]![0]).toMatchObject({ kind: 'ask', board: 'a.html' })
    expect((onSend.mock.calls[0]![0] as { marks: unknown[]; whole?: boolean }).marks).toHaveLength(2)
    expect((onSend.mock.calls[0]![0] as { whole?: boolean }).whole).toBeUndefined()
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Ask the agent' })).toBeNull())
    // They stay, but went: the next ask is about nothing drawn, the whole design.
    expect(document.querySelectorAll('[data-drawn]')).toHaveLength(2)
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Tools' })).getByRole('button', { name: 'Ask the agent' }))
    expect((await screen.findByRole('region', { name: 'Ask the agent' })).querySelector('[data-ask-about]')).toBeNull()
  })

  test('a sticky note goes as a note, for people', async () => {
    const { onSend } = markUp()
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Sticky note: not sent to the agent' }))
    fireEvent.pointerDown(document.querySelector('[data-board-cover="today.html"]')!, { button: 0, pointerId: 1, clientX: 200, clientY: 200 })
    const card = await screen.findByRole('dialog', { name: 'Comment' })
    expect((within(card).getByRole('checkbox', { name: /Ask the agent/ }) as HTMLInputElement).checked, 'a sticky note is for people').toBe(false)
    fireEvent.change(card.querySelector('textarea')!, { target: { value: 'Ask legal' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save the note' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0]![0]).toMatchObject({ kind: 'note', board: 'today.html', text: 'Ask legal', marks: [] })
  })

  test('a sticky note goes anywhere: beside the boards, on the canvas, by its own pixels', async () => {
    const { onSend } = markUp()
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Sticky note: not sent to the agent' }))
    const canvas = screen.getByRole('application')
    // The top left corner: room the fit leaves around the boards, no board under it.
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
    const card = await screen.findByRole('dialog', { name: 'Comment' })
    expect((within(card).getByRole('checkbox', { name: /only on a board/ }) as HTMLInputElement).disabled, 'on no board: for people alone').toBe(true)
    fireEvent.change(card.querySelector('textarea')!, { target: { value: 'Room for a fourth' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save the note' }))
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

  test("a comment's marks, as they went with it, are drawn over its board while its pin is pointed at or it is open", async () => {
    const marked: Comment = { id: 'c1', kind: 'ask', board: 'a.html', at: [100, 100], marks: [{ kind: 'box', colour: '#e5484d', from: [10, 10], to: [200, 120] }], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Make it green', replies: [] }
    const elsewhere: Comment = { ...marked, id: 'c2', at: [900, 600], state: 'dark', text: 'In the dark' }
    markUp([marked, elsewhere])
    const pin = await screen.findByRole('button', { name: /^Comment 1: Make it green/ })
    const marks = () => document.querySelector('[data-marks="c1"]')
    expect(marks(), 'the drawings themselves are on the board: not drawn twice').toBeNull()
    fireEvent.pointerEnter(pin)
    expect(marks()).toBeTruthy()
    expect(document.querySelector('[data-marks="c2"]')).toBeNull()
    fireEvent.pointerLeave(pin)
    expect(marks()).toBeNull()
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
    expect(document.querySelector('[data-marks="c1"]')).toBeTruthy()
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

  test('the pins drawn are the ones the page lists: unsaid, the threads not resolved; the open one always', async () => {
    const open: Comment = { id: 'c1', kind: 'ask', board: 'a.html', at: [100, 100], marks: [], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Make it green', replies: [] }
    const resolved: Comment = { ...open, id: 'c2', text: 'Settled', resolved: { by: { name: 'Ben' }, at: '2026-12-12T11:00:00.000Z' } }
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    const canvas = (more: object) => <DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" comments={[open, resolved]} {...more} />
    const { rerender } = renderWithHost(canvas({}), host)
    await screen.findByRole('button', { name: /^Comment 1/ })
    const pins = () => [...document.querySelectorAll<HTMLElement>('[data-pin]')].map(pin => pin.dataset['pin'])
    expect(pins()).toEqual(['c1'])
    rerender(canvas({ pins: ['c2'] }))
    expect(pins()).toEqual(['c2'])
    expect(document.querySelector('[data-pin="c2"]')!.getAttribute('data-resolved')).toBe('true')
    rerender(canvas({ pins: [] }))
    expect(pins(), 'pins hidden').toEqual([])
    rerender(canvas({ pins: [], focused: 'c1' }))
    expect(pins(), 'the comment open keeps its pin').toEqual(['c1'])
  })

  test('a comment is a pin on its board, and an answer owed shows on it', async () => {
    const comment: Comment = { id: 'c1', kind: 'ask', board: 'a.html', at: [100, 100], marks: [], by: { name: 'Ana' }, made: '2026-12-12T10:00:00.000Z', text: 'Make it green', replies: [] }
    markUp([comment])
    const pin = await screen.findByRole('button', { name: /^Comment 1: Make it green/ })
    expect(pin.getAttribute('data-owed')).toBe('true')
  })
})

describe('a thread open', () => {
  beforeEach(() => {
    Element.prototype.getAnimations ??= () => []
  })
  const ASKED: Comment = {
    id: 'c1',
    kind: 'ask',
    board: 'a.html',
    at: [100, 100],
    marks: [],
    by: { name: 'Ana Lee' },
    made: '2026-12-12T10:00:00.000Z',
    text: 'Make it green',
    kept: 'comments/c1/0',
    sessions: ['session-1'],
    replies: [{ by: { name: 'Agent', session: 'session-1' }, at: '2026-12-12T10:02:00.000Z', text: 'Done: it is green.', agent: true, changed: ['a.html'] }],
  }

  /** The canvas with one comment, open from the start; `closed`, not open yet. */
  function opened(comment: Comment = ASKED, closed = false) {
    const onFocus = vi.fn()
    const onReply = vi.fn(async () => ({ ok: true as const, comment }))
    const presses = { onResolve: vi.fn(async () => ({ ok: true as const })), onEdit: vi.fn(async () => ({ ok: true as const })), onDelete: vi.fn(async () => ({ ok: true as const })), onUndo: vi.fn(async () => ({ ok: true as const })), onRethink: vi.fn(async () => ({ ok: true as const, comment })) }
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    const canvas = (focused: string | undefined) => <DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" comments={[comment]} focused={focused} onFocus={onFocus} onSend={vi.fn()} onReply={onReply} presses={() => presses} />
    const { rerender } = renderWithHost(canvas(closed ? undefined : 'c1'), host)
    return { onFocus, onReply, presses, rerender, canvas }
  }

  test('beside its pin: who wrote it, the comment, the agent’s answer in plain words with Undo and Rethink this quietly under it; no model line, no chips', async () => {
    const { presses } = opened()
    const thread = await screen.findByRole('region', { name: /^Thread: Make it green/ })
    const pin = document.querySelector<HTMLElement>('[data-pin="c1"]')!
    expect(Number.parseFloat(thread.style.left)).toBeGreaterThan(Number.parseFloat(pin.style.left))
    expect(thread.textContent).toContain('Ana')
    expect(thread.textContent).toContain('Done: it is green.')
    expect(thread.textContent).not.toMatch(/Changed|Not answered|Answered/)
    fireEvent.click(within(thread).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(presses.onUndo).toHaveBeenCalledWith(0, true))
    fireEvent.click(within(thread).getByRole('button', { name: 'Rethink this' }))
    await waitFor(() => expect(presses.onRethink).toHaveBeenCalled())
    fireEvent.click(within(thread).getByRole('button', { name: 'Resolve' }))
    await waitFor(() => expect(presses.onResolve).toHaveBeenCalledWith(true))
  })

  test('a reply closed before it is sent is there when the comment is opened again', async () => {
    const { rerender, canvas } = opened()
    const reply = () => screen.findByRole('textbox', { name: 'Reply to the agent' }) as Promise<HTMLTextAreaElement>
    fireEvent.change(await reply(), { target: { value: 'Greener' } })
    rerender(canvas(undefined))
    expect(screen.queryByRole('textbox', { name: 'Reply to the agent' })).toBeNull()
    rerender(canvas('c1'))
    expect((await reply()).value).toBe('Greener')
  })

  test('a reply goes with Enter, @agent ready on an ask; ✕, Escape and a click on the empty canvas close it', async () => {
    const { onReply, onFocus } = opened()
    const thread = await screen.findByRole('region', { name: /^Thread: Make it green/ })
    expect(thread.textContent).toContain('@agent')
    const reply = within(thread).getByRole('textbox', { name: 'Reply to the agent' })
    fireEvent.change(reply, { target: { value: 'Greener' } })
    fireEvent.keyDown(reply, { key: 'Enter', shiftKey: true })
    expect(onReply).not.toHaveBeenCalled()
    fireEvent.keyDown(reply, { key: 'Enter' })
    await waitFor(() => expect(onReply).toHaveBeenCalledWith('c1', 'Greener'))
    fireEvent.keyDown(reply, { key: 'Escape' })
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
    onFocus.mockClear()
    fireEvent.click(within(thread).getByRole('button', { name: 'Close the thread' }))
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
    onFocus.mockClear()
    const canvas = screen.getByRole('application')
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 590 })
    fireEvent.pointerUp(canvas, { button: 0, pointerId: 1, clientX: 10, clientY: 590 })
    expect(onFocus).toHaveBeenLastCalledWith(undefined)
  })

  test('closed, the keyboard is on the canvas', async () => {
    const { rerender, canvas } = opened()
    const thread = await screen.findByRole('region', { name: /^Thread: Make it green/ })
    const reply = within(thread).getByRole('textbox', { name: 'Reply to the agent' })
    reply.focus()
    expect(document.activeElement).toBe(reply)
    rerender(canvas(undefined))
    // Not on the page's body, from where the page's first press would take it.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('application')))
  })

  test('closed, its pin shows its card to the pointer: who, when, the words, how many replies', async () => {
    const { rerender, canvas } = opened()
    await screen.findByRole('region', { name: /^Thread: Make it green/ })
    // The pin was first drawn under its open thread, with no card: it has one once the thread is closed.
    rerender(canvas(undefined))
    const pin = document.querySelector<HTMLElement>('[data-pin="c1"]')!
    fireEvent.pointerEnter(pin, { pointerType: 'mouse' })
    fireEvent.mouseEnter(pin)
    fireEvent.mouseMove(pin)
    const card = await waitFor(() => {
      const shown = document.querySelector<HTMLElement>('[data-overlay="panel"]')
      expect(shown).toBeTruthy()
      return shown!
    })
    expect(card.textContent).toContain('Ana')
    expect(card.textContent).toContain('Make it green')
    expect(card.textContent).toContain('1 reply')
  })

  test('its pin out of view, "More comments" says so, and goes to it; opened, the canvas moves to it', async () => {
    const far: Comment = { ...ASKED, at: [1270, 790] }
    const { rerender, canvas, onFocus } = opened({ ...far }, true)
    await screen.findByTitle('A · Side')
    const pin = () => document.querySelector<HTMLElement>('[data-pin="c1"]')
    expect(Number.parseFloat(pin()!.style.left), 'fitted: in the canvas’s right part, where the thread has no room').toBeGreaterThan(1000 - 360)
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(pin(), 'out of view').toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^More comments\s*1/ }))
    expect(onFocus).toHaveBeenLastCalledWith('c1')
    rerender(canvas('c1'))
    await waitFor(() => expect(Number.parseFloat(pin()!.style.left)).toBeLessThan(1000 - 360))
    expect(screen.queryByRole('button', { name: /^More comments/ })).toBeNull()
  })

  test('opened from beside the canvas (the page’s list, a link), its board too small to read, the canvas zooms in on its pin, and its thread stands clear of the page’s panel; opened by its own pin, the canvas stays as it is', async () => {
    // A link opens the canvas on it: fitted at 34%, it zooms to 50% at once, the pin staying where it is.
    const { rerender, canvas, onFocus } = opened()
    const thread = () => screen.findByRole('region', { name: /^Thread: Make it green/ })
    const percent = () => screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent
    await thread()
    expect(percent()).toBe('50%')
    // Its own pin pressed: nothing zooms.
    rerender(canvas(undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    expect(percent()).toBe('34%')
    fireEvent.click(document.querySelector<HTMLElement>('[data-pin="c1"]')!)
    expect(onFocus).toHaveBeenLastCalledWith('c1')
    rerender(canvas('c1'))
    await thread()
    expect(percent()).toBe('34%')
    cleanup()

    // A panel of the page over the canvas's right 328: a pin under it is moved left of it, the thread between the two.
    const under: Comment = { ...ASKED, at: [1200, 100] }
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" comments={[under]} focused="c1" aside={328} onFocus={vi.fn()} />, host)
    const beside = await thread()
    const pin = Number.parseFloat(document.querySelector<HTMLElement>('[data-pin="c1"]')!.style.left)
    expect(pin).toBeLessThan(1000 - 328 - 320)
    expect(Number.parseFloat(beside.style.left)).toBeGreaterThan(pin)
    expect(Number.parseFloat(beside.style.left) + 320).toBeLessThanOrEqual(1000 - 328)
  })

  test('an ask of the whole design has no pin on the canvas, open or not, and is no "More comments"; opened, its thread stands at the canvas’s top right, clear of the page’s panel, and the canvas stays as it is', async () => {
    // Three of them, as the bar sent them: each kept with the first board, at its top right corner.
    const whole = (id: string, text: string): Comment => ({ ...ASKED, id, board: 'today.html', at: [1264, 16], whole: true, text })
    const all = [whole('c1', 'Warmer colours'), whole('c2', 'Bigger type'), whole('c3', 'Less text'), { ...ASKED, id: 'c4', text: 'Make it green' }]
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    const canvas = (focused: string | undefined) => <DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" comments={all} focused={focused} aside={328} onFocus={vi.fn()} />
    const { rerender } = renderWithHost(canvas(undefined), host)
    const pins = () => [...document.querySelectorAll<HTMLElement>('[data-pin]')].map(pin => pin.dataset['pin'])
    await waitFor(() => expect(pins()).toEqual(['c4']))
    expect(document.querySelector('[data-pins]'), 'no cluster of them at the first board’s corner').toBeNull()
    // Out of view, they are no comments to go to: the one with a pin alone is.
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(pins()).toEqual([])
    expect(screen.getByRole('button', { name: /^More comments/ }).textContent).toBe('More comments 1')
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    const world = () => (screen.getByRole('application').querySelector(':scope > .origin-top-left') as HTMLElement).style.transform
    const before = world()
    rerender(canvas('c2'))
    const thread = await screen.findByRole('region', { name: /^Thread: Bigger type/ })
    expect(pins()).toEqual(['c4'])
    expect([thread.style.left, thread.style.top]).toEqual([`${1000 - 328 - 8 - 320}px`, '8px'])
    expect(world(), 'no pin to go to').toBe(before)
  })

  test('pins: the writer’s first letter, a dot while an answer is owed; near ones are one, with how many, which zooms in to them', async () => {
    const near: Comment = { ...ASKED, id: 'c2', at: [130, 130], by: { name: 'Rom' }, text: 'Bigger', replies: [] }
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" comments={[ASKED, near]} />, host)
    const group = await screen.findByRole('button', { name: '2 comments here: show them' })
    expect(group.textContent).toBe('2')
    fireEvent.click(group)
    const ana = await screen.findByRole('button', { name: /^Comment 1: Make it green/ })
    expect(ana.textContent).toBe('A')
    expect(ana.getAttribute('data-owed')).toBe('false')
    expect(screen.getByRole('button', { name: /^Comment 2: Bigger/ }).querySelector('.bg-warning'), 'an answer owed').toBeTruthy()
  })
})

describe('one board alone, and the keys', () => {
  beforeEach(() => {
    Element.prototype.getAnimations ??= () => []
  })

  function open(more: object = {}, answer: (name: string, input: Record<string, unknown>) => unknown = () => null) {
    const onView = vi.fn()
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : answer(name, input)), [], { pageHref: (segment: string, path: string[] = [], projectId?: string) => `/${projectId}/${segment}/${path.join('/')}` })
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" onSend={vi.fn()} onView={onView} {...more} />, host)
    return { host, onView }
  }
  const alone = () => document.querySelector<HTMLElement>('[data-board-alone]')
  const percent = () => screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent

  test('the icon over a board opens it alone: a bar with the way back, the other boards, and Fit or Fill; the page is told which board', async () => {
    const { onView } = open()
    await screen.findByTitle('A · Side')
    // The icons show while the pointer is on the board.
    const icons = document.querySelector<HTMLElement>('[data-board-icons="a.html"]')!
    expect(icons.className).toMatch(/(^| )hidden( |$)/)
    fireEvent.pointerEnter(document.querySelector('[data-board-cover="a.html"]')!)
    expect(icons.className).not.toMatch(/(^| )hidden( |$)/)
    fireEvent.click(within(icons).getByRole('button', { name: 'Open A · Side alone' }))

    const bar = await screen.findByRole('toolbar', { name: 'A · Side, shown alone' })
    expect(onView).toHaveBeenLastCalledWith({ board: 'a.html' })
    expect(screen.queryByTitle('Today'), 'the other boards are not drawn').toBeNull()
    expect(screen.queryByRole('button', { name: /^Zoom \d+%/ }), 'no canvas to zoom').toBeNull()
    // Fit: all of it in the view, 1000 by 600 less the room around it; Fill: as wide as the view.
    const fitted = Math.min(952 / 1280, 480 / 800)
    expect(Number.parseFloat(alone()!.style.width)).toBeCloseTo(1280 * fitted, 1)
    expect(Number.parseFloat(alone()!.style.height)).toBeCloseTo(800 * fitted, 1)
    fireEvent.click(within(bar).getByRole('radio', { name: 'Fill' }))
    expect(Number.parseFloat(alone()!.style.width)).toBeCloseTo(952, 1)
    expect(onView).toHaveBeenLastCalledWith({ board: 'a.html', size: 'fill' })
    fireEvent.click(within(bar).getByRole('radio', { name: 'Fit' }))
    expect(onView, 'the way a fixed board is by itself is not said').toHaveBeenLastCalledWith({ board: 'a.html' })
    fireEvent.click(within(bar).getByRole('radio', { name: 'Fill' }))
    // Taller than the view now: the wheel moves it up, no further than its foot.
    const top = () => Number.parseFloat(alone()!.style.top)
    const before = top()
    act(() => void screen.getByRole('application').dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true })))
    expect(top()).toBe(before - 60)
    act(() => void screen.getByRole('application').dispatchEvent(new WheelEvent('wheel', { deltaY: 5000, bubbles: true, cancelable: true })))
    expect(top()).toBeCloseTo(before - (800 * (952 / 1280) - 480), 1)

    // The other boards, by the board's title.
    await openMenu(within(bar).getByRole('button', { name: 'Board: A · Side' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Today' }))
    expect(await screen.findByRole('toolbar', { name: 'Today, shown alone' })).toBeTruthy()
    expect(onView).toHaveBeenLastCalledWith({ board: 'today.html' })
    expect(screen.getByTitle('Today')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Back to all boards' }))
    expect(await screen.findByTitle('A · Side')).toBeTruthy()
    expect(alone()).toBeNull()
    expect(onView).toHaveBeenLastCalledWith({})
  })

  test('a link opens the canvas on one board alone, and Escape goes back to all of them; or with one board selected', async () => {
    const { onView } = open({ start: { board: 'a.html', size: 'fill' } })
    expect(await screen.findByRole('toolbar', { name: 'A · Side, shown alone' })).toBeTruthy()
    expect((screen.getByRole('radio', { name: 'Fill' }) as HTMLElement).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(alone()).toBeNull()
    expect(onView).toHaveBeenLastCalledWith({})
    cleanup()

    const selected = open({ start: { selected: 'a.html' } })
    expect((await screen.findByRole('button', { name: /^A · Side/ })).className).toContain('text-info')
    expect(selected.onView).toHaveBeenLastCalledWith({ selected: 'a.html' })
    // Another board selected by its title: the page is told.
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    expect(selected.onView).toHaveBeenLastCalledWith({ selected: 'today.html' })
  })

  test('⇧1 fits all boards, ⇧0 goes to 100%, ⇧2 zooms to the board selected, and says so when none is', async () => {
    open()
    await screen.findByTitle('A · Side')
    expect(percent()).toBe('34%')
    fireEvent.keyDown(window, { key: ')', code: 'Digit0', shiftKey: true })
    expect(percent()).toBe('100%')
    fireEvent.keyDown(window, { key: '!', code: 'Digit1', shiftKey: true })
    expect(percent()).toBe('34%')
    fireEvent.keyDown(window, { key: '@', code: 'Digit2', shiftKey: true })
    expect(percent(), 'nothing selected: nothing zooms').toBe('34%')
    expect(await screen.findByText(/to select it, then press/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^A · Side/ }))
    fireEvent.keyDown(window, { key: '@', code: 'Digit2', shiftKey: true })
    // 1280 by 800 in 1000 by 600, less the room a fit leaves: 432 of 800 high.
    expect(percent()).toBe('54%')
    // Without Shift, 2 is no key of the canvas's.
    fireEvent.keyDown(window, { key: '!', code: 'Digit1', shiftKey: true })
    fireEvent.keyDown(window, { key: '2', code: 'Digit2' })
    expect(percent()).toBe('34%')
  })

  test("a board's right-click menu also copies its HTML, renames it, makes a copy of it and deletes it, each by its key too; ⌘Z takes each back", async () => {
    const done = { ok: true as const }
    const onBoards = { rename: vi.fn(async () => done), duplicate: vi.fn(async () => ({ ...done, copy: 'a-copy.html' })), remove: vi.fn(async () => done), restore: vi.fn(async () => done) }
    open({ onBoards })
    await screen.findByTitle('A · Side')
    const writeText = vi.fn(async (_text: string) => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const menu = async () => {
      fireEvent.contextMenu(document.querySelector('[data-board-cover="a.html"]')!)
      return (await screen.findAllByRole('menuitem')).map(item => item.textContent)
    }
    expect((await menu()).slice(-4)).toEqual(['Copy as HTML', 'RenameF2', `Duplicate${withMod('D')}`, `Delete${DELETE_KEY}`])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy as HTML' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('<p>a.html</p>'))
    expect(await screen.findByText('Copied as HTML.')).toBeTruthy()

    // Rename: its title is typed over in place; Escape leaves it, Enter keeps it.
    await menu()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Rename/ }))
    fireEvent.keyDown(await screen.findByRole('textbox', { name: 'A new title for A · Side' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'A new title for A · Side' })).toBeNull()
    expect(onBoards.rename).not.toHaveBeenCalled()
    // By its key, the board selected by its title.
    fireEvent.click(screen.getByRole('button', { name: /^A · Side/ }))
    fireEvent.keyDown(window, { key: 'F2' })
    const title = await screen.findByRole('textbox', { name: 'A new title for A · Side' })
    fireEvent.change(title, { target: { value: ' A · Summary at the side ' } })
    fireEvent.keyDown(title, { key: 'Enter', isComposing: true })
    expect(document.activeElement, 'the Enter that composes a character').toBe(title)
    fireEvent.keyDown(title, { key: 'Enter' })
    await waitFor(() => expect(onBoards.rename).toHaveBeenCalledWith('a.html', 'A · Summary at the side'))
    expect(onBoards.rename).toHaveBeenCalledTimes(1)
    expect(document.activeElement, 'the keyboard is the canvas’s again').toBe(screen.getByRole('application'))
    await act(async () => {})
    fireEvent.keyDown(window, { key: 'z', metaKey: true })
    await waitFor(() => expect(onBoards.rename).toHaveBeenLastCalledWith('a.html', 'A · Side'))

    fireEvent.keyDown(window, { key: 'd', metaKey: true })
    await waitFor(() => expect(onBoards.duplicate).toHaveBeenCalledWith('a.html'))
    await act(async () => {})
    fireEvent.keyDown(window, { key: 'z', metaKey: true })
    await waitFor(() => expect(onBoards.remove).toHaveBeenCalledWith('a-copy.html'))
    fireEvent.keyDown(window, { key: 'z', metaKey: true, shiftKey: true })
    await waitFor(() => expect(onBoards.restore).toHaveBeenCalledWith('a-copy.html'))

    fireEvent.click(screen.getByRole('button', { name: /^A · Side/ }))
    fireEvent.keyDown(window, { key: 'Backspace' })
    await waitFor(() => expect(onBoards.remove).toHaveBeenLastCalledWith('a.html'))
    expect(await screen.findByText(`Deleted A · Side. ${withMod('Z')} puts it back.`)).toBeTruthy()
    fireEvent.keyDown(window, { key: 'z', metaKey: true })
    await waitFor(() => expect(onBoards.restore).toHaveBeenLastCalledWith('a.html'))
    // One the design refuses is said.
    onBoards.remove.mockResolvedValueOnce({ ok: false, error: 'A design needs at least one board.' } as never)
    await menu()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Delete/ }))
    expect(await screen.findByText('A design needs at least one board.')).toBeTruthy()
  })

  test("a board's right-click menu: open it alone, copy a link that opens it alone, copy its picture or download it, as the server draws it", async () => {
    const png = btoa('PNG-drawn')
    const { host } = open({}, name => (name === 'picture' ? { ok: true, png } : null))
    const say = async (title: string, data: object) => {
      const frame = (await screen.findByTitle(title)) as HTMLIFrameElement
      await new Promise(resolve => {
        frame.addEventListener('load', resolve, { once: true })
        setTimeout(resolve, 300)
      })
      act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow })))
    }
    await say('A · Side', { designs: 'state', state: 'dark' })
    const writeText = vi.fn(async (_text: string) => {})
    const write = vi.fn(async (_items: unknown[]) => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText, write } })
    vi.stubGlobal('ClipboardItem', class { constructor(readonly items: Record<string, Promise<Blob>>) {} })
    const made = vi.fn((_blob: Blob) => 'blob:made')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: made, revokeObjectURL: () => {} }))
    const menu = async () => {
      fireEvent.contextMenu(document.querySelector('[data-board-cover="a.html"]')!)
      return (await screen.findAllByRole('menuitem')).map(item => item.textContent)
    }
    expect(await menu()).toEqual(['Open alone', 'Use the board', 'Copy link to this board', 'Copy as PNG', 'Download PNG', 'Copy as HTML'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy link to this board' }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    const link = new URL(writeText.mock.calls[0]![0])
    expect(link.pathname).toBe('/p/designs/2026-12-11_cart')
    expect([link.searchParams.get('board'), link.searchParams.get('view')], 'the board alone, in the view it shows').toEqual(['a.html', 'a.html:dark'])
    expect(await screen.findByText(/Link copied/)).toBeTruthy()

    await menu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy as PNG' }))
    await waitFor(() => expect(write).toHaveBeenCalled())
    expect(host.call).toHaveBeenCalledWith('p', 'picture', { folder: '2026-12-11_cart', file: 'a.html', state: 'dark' })
    const copied = await (write.mock.calls[0]![0] as Array<{ items: Record<string, Promise<Blob>> }>)[0]!.items['image/png']!
    expect([copied.type, await copied.text()]).toEqual(['image/png', 'PNG-drawn'])
    expect(await screen.findByText('Copied as PNG.')).toBeTruthy()

    await menu()
    const pressed = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      pressed.mock.contexts.push(this)
    })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Download PNG' }))
    await waitFor(() => expect(pressed).toHaveBeenCalled())
    expect((pressed.mock.contexts[0] as HTMLAnchorElement).download).toBe('2026-12-11_cart-a.png')

    await menu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open alone' }))
    expect(await screen.findByRole('toolbar', { name: 'A · Side, shown alone' })).toBeTruthy()
  })

  test('a board’s title row is as wide as the board, its title cut short there, its icons at its right; with no room above a board, none', async () => {
    const boards = [
      { file: 'a.html', title: 'A rather long title for a board this narrow', x: 0, y: 0, w: 400, h: 300 },
      { file: 'b.html', title: 'B', x: 0, y: 310, w: 400, h: 300 },
      { file: 'c.html', title: 'C', x: 500, y: 0, w: 400, h: 300 },
    ]
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={{ title: 'Cart', status: 'open' as const, boards }} written={{ 'a.html': '1', 'b.html': '1', 'c.html': '1' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="narrow" onSend={vi.fn()} />, host)
    await screen.findByTitle('C')
    const row = (file: string) => document.querySelector<HTMLElement>(`[data-board-title="${file}"]`)
    const a = row('a.html')!
    const c = row('c.html')!
    expect(Number.parseFloat(a.style.width), 'as wide as its board').toBeLessThan(Number.parseFloat(c.style.left) - Number.parseFloat(a.style.left))
    expect(a.querySelector('button')!.className).toContain('truncate')
    expect(a.querySelector('[data-board-icons]')!.className).toContain('ml-auto')
    // 10 apart on the canvas: no room for B's title between A and B; its menu does what its icons would.
    expect(row('b.html')).toBeNull()
  })

  test('a picture that cannot be drawn says why', async () => {
    open({}, name => (name === 'picture' ? { ok: false, error: 'Could not draw the board: no Chrome on this computer' } : null))
    await screen.findByTitle('A · Side')
    fireEvent.click(screen.getByRole('button', { name: 'Download A · Side as PNG' }))
    expect(await screen.findByText(/no Chrome on this computer/)).toBeTruthy()
  })

  test('a design of pages alone is always one page at a time, with no way back to a canvas', async () => {
    const pages = { title: 'Product', status: 'open' as const, boards: [{ file: 'one.html', title: 'One', x: 0, y: 0, w: 1280, h: 1000, page: true as const }, { file: 'two.html', title: 'Two', x: 1400, y: 0, w: 1280, h: 1000, page: true as const }] }
    const onView = vi.fn()
    renderWithHost(<DesignCanvas design={pages} written={{ 'one.html': '1', 'two.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_product' }} fitKey="product" onSend={vi.fn()} onView={onView} />, designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null)))
    const bar = await screen.findByRole('toolbar', { name: 'One, shown alone' })
    expect(within(bar).queryByRole('button', { name: 'Back to all boards' })).toBeNull()
    // A page fills the view, as wide as it is, at its own scale.
    expect((within(bar).getByRole('radio', { name: 'Fill' }) as HTMLElement).getAttribute('aria-checked')).toBe('true')
    expect(alone()!.style.width).toBe('952px')
    expect((await screen.findByTitle('One') as HTMLIFrameElement).style.transform).toBe('')
    // Fitted, it is drawn at the size its design gives it, scaled so all of it is seen.
    fireEvent.click(within(bar).getByRole('radio', { name: 'Fit' }))
    expect(Number.parseFloat(alone()!.style.height)).toBeCloseTo(480, 1)
    expect((screen.getByTitle('One') as HTMLIFrameElement).style.width).toBe('1280px')
    expect(onView, 'the first page as it opens is not said, another size is').toHaveBeenCalledWith({})
    expect(onView).toHaveBeenLastCalledWith({ board: 'one.html', size: 'fit' })
    // Escape leaves no page for a canvas the design has not: the page shown stays.
    await openMenu(within(bar).getByRole('button', { name: 'Board: One' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Two' }))
    expect(await screen.findByRole('toolbar', { name: 'Two, shown alone' })).toBeTruthy()
    expect(onView).toHaveBeenLastCalledWith({ board: 'two.html' })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('toolbar', { name: 'Two, shown alone' })).toBeTruthy()
  })
})

describe('the others on the design', () => {
  test("each one's cursor is drawn where their pointer is on a board, with their name; this page's pointer is said where it is", async () => {
    const point = vi.fn()
    const others = [
      { id: 7, person: { login: 'rom', name: 'Rom' }, colour: '#e5484d', pointer: { file: 'a.html', at: [100, 200] as [number, number] } },
      // Off the design, and on a board this design has not: not drawn.
      { id: 8, person: { login: 'dani' }, colour: '#3e63dd' },
      { id: 9, person: { login: 'ghost' }, colour: '#30a46c', pointer: { file: 'gone.html', at: [0, 0] as [number, number] } },
    ]
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" room={{ doc: undefined, login: undefined, others, point }} />, host)
    await screen.findByTitle('A · Side')
    // Fitted at 904 / 2680, 48 from the left: board A starts 1400 in.
    const scale = 904 / 2680
    const cursor = document.querySelector<HTMLElement>('[data-live-cursor="rom"]')!
    expect(cursor.textContent).toBe('Rom')
    const [x, y] = cursor.style.transform.match(/-?[\d.]+/g)!.map(Number) as [number, number]
    expect(x).toBeCloseTo(48 + (1400 + 100) * scale, 1)
    expect(document.querySelectorAll('[data-live-cursor]')).toHaveLength(1)

    // This page's pointer where Rom's cursor is drawn is said to be where Rom's is: the same place of the same board.
    const canvas = screen.getByRole('application')
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: x, clientY: y })
    const said = point.mock.calls.at(-1)![0]
    expect(said.file).toBe('a.html')
    expect(said.at[0]).toBeCloseTo(100, 3)
    expect(said.at[1]).toBeCloseTo(200, 3)
    // Beside the boards, on the canvas, in its own pixels.
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 48 + 1340 * scale, clientY: y })
    expect(point.mock.calls.at(-1)![0].file).toBeUndefined()
    expect(point.mock.calls.at(-1)![0].at[0]).toBeCloseTo(1340, 3)
    fireEvent.pointerLeave(canvas)
    expect(point.mock.calls.at(-1)![0]).toBeNull()
  })
})

describe('a board edited by hand', () => {
  beforeEach(() => {
    Element.prototype.getAnimations ??= () => []
  })
  // The element the fake board answers: as big as its board, so a press anywhere on the board is on it.
  const H1 = { label: 'h1 · Your orders', selector: 'h1', rect: { x: 0, y: 0, w: 1280, h: 800 } }
  // What holds it, picked by ⇧Enter.
  const HEADER = { label: 'header · Your orders', selector: 'header', rect: { x: 0, y: 0, w: 1280, h: 800 } }
  const handOf = (path: number[], more: object = {}) => ({ path, tag: 'h1', words: true, said: 'Your orders', css: 'color: red', looks: { color: 'rgb(255, 0, 0)', 'font-size': '32px', 'font-weight': '400' }, layers: path.map((_n, at) => (at === path.length - 1 ? 'Heading “Your orders”' : at === 1 ? 'Header' : 'Box')), ...more })
  type Asked = { designs: string; ask?: number; edit?: true; path?: number[]; css?: string; html?: string; to?: number; x?: number; y?: number }
  // A point of board A, clear of where the panel stands at the canvas's right.
  const ON_A = { clientX: 600, clientY: 250 }

  /** The canvas with Select editing by hand, and board A answering as the bridge in it does. */
  async function edited(written: (file: string, element: object, edit: object) => Promise<HandWritten> = async () => ({ ok: true, stamp: '9', was: '2' }), place = 2) {
    const onHand = vi.fn(written)
    let html = (file: string) => `<p>${file}</p>`
    const host = designsHost((name, input) => (name === 'board' ? { html: html(String(input['file'])) } : null))
    const canvas = (stamp: string) => <DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': stamp }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" onSend={async () => ({ ok: false as const, error: 'not sent' })} onHand={onHand} />
    const { rerender } = renderWithHost(canvas('2'), host)
    const asked: Asked[] = []
    // The words the element says, as the board has them now.
    let words = 'Your orders'
    /** The frame of board A as it is now, answering. */
    const answering = async () => {
      const frame = (await screen.findByTitle('A · Side')) as HTMLIFrameElement
      await new Promise(resolve => {
        frame.addEventListener('load', resolve, { once: true })
        setTimeout(resolve, 300)
      })
      const board = frame.contentWindow!
      const say = (data: object) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: board })))
      vi.spyOn(board, 'postMessage').mockImplementation(((message: Asked) => {
        asked.push(message)
        const at = (hand: object, more: object = {}) => ({ designs: 'at', ask: message.ask, element: H1, hand, ...more })
        const answer =
          message.designs === 'at'
            ? at(handOf([0, 0, 1]), message.edit ? { edit: true } : {})
            : message.designs === 'element'
              ? message.path!.length === 2
                ? at(handOf(message.path!, { tag: 'header', words: false, said: 'Your orders' }), { element: HEADER })
                : at(handOf(message.path!, { said: words, looks: { color: 'rgb(255, 0, 0)', 'font-size': '32px', 'font-weight': '700' } }))
              : message.designs === 'style'
                ? at(handOf(message.path!, { css: message.css }))
                : message.designs === 'line'
                  ? ((words = String(message.html)), at(handOf(message.path!, { said: words })))
                : message.designs === 'place'
                  ? { designs: 'place', ask: message.ask, to: place, line: { x: 0, y: 400, w: 1280, h: 3 } }
                  : message.designs === 'move'
                    ? at(handOf([0, 0, message.to!]))
                    : null
        if (answer) queueMicrotask(() => void say(answer))
      }) as typeof board.postMessage)
      return { frame, say }
    }
    const { frame, say } = await answering()
    const cover = () => document.querySelector<HTMLElement>('[data-board-cover="a.html"]')!
    /** A click on the element, and its panel opened from its bar, unless it is open. */
    const click = async () => {
      fireEvent.pointerDown(cover(), { button: 0, pointerId: 1, ...ON_A })
      fireEvent.pointerUp(cover(), { pointerId: 1, ...ON_A })
      const bar = await screen.findByRole('toolbar', { name: 'Actions for h1 · Your orders' })
      const properties = within(bar).getByRole('button', { name: 'Properties' })
      if (properties.getAttribute('aria-pressed') !== 'true') fireEvent.click(properties)
      return screen.findByRole('complementary', { name: 'Properties of h1 · Your orders' })
    }
    const of = (kind: string) => asked.filter(each => each.designs === kind)
    const say2 = (data: { designs: string; text?: string; html?: string; was?: string; path?: number[] }) => {
      if (data.designs === 'words' && data.text !== undefined) words = data.text
      say(data)
    }
    return { onHand, asked, of, say: say2, frame, cover, click, rerender, canvas, answering, setHtml: (next: typeof html) => void (html = next) }
  }

  test('the pointer outlines the innermost thing under it, a click picks that very thing, ⇧Enter what holds it; the board is still used, by its menu', async () => {
    const { asked, cover, click } = await edited()
    fireEvent.pointerMove(cover(), { pointerId: 1, ...ON_A })
    await waitFor(() => expect(document.querySelector('[data-outline="hover"]')).toBeTruthy())
    expect(document.querySelector('[data-outline="hover"]')!.textContent, 'no label').toBe('')
    const panel = await click()
    expect(asked.find(each => each.designs === 'at' && each.edit === undefined)).toBeTruthy()
    expect(panel.dataset['side']).toBe('right')
    await waitFor(() => expect(document.querySelector('[data-outline="picked"]')).toBeTruthy())
    // Pressed where the panel stands, at the canvas's right, the panel stands at the left: the next press there is the board's still.
    fireEvent.pointerDown(cover(), { button: 0, pointerId: 1, clientX: 900, clientY: 250 })
    fireEvent.pointerUp(cover(), { pointerId: 1, clientX: 900, clientY: 250 })
    await waitFor(() => expect(screen.getByRole('complementary', { name: /^Properties of/ }).dataset['side']).toBe('left'))
    fireEvent.keyDown(window, { key: 'Enter', shiftKey: true })
    await waitFor(() => expect(asked.filter(each => each.designs === 'element').at(-1)?.path).toEqual([0, 0]))
    expect(await screen.findByRole('complementary', { name: 'Properties of header · Your orders' })).toBeTruthy()
    // A double click no longer hands the board over: its menu does (the icon over it plays it, alone).
    expect(screen.queryByText('· In use: Esc to leave')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Use A · Side/ })).toBeNull()
    fireEvent.contextMenu(cover())
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Use the board' }))
    expect(await screen.findByText('· In use: Esc to leave')).toBeTruthy()
  })

  test('the panel does not open by itself: the bar opens it, reading the element as the board draws it now; it stays open for the next element, until closed', async () => {
    const { of, cover } = await edited()
    fireEvent.pointerDown(cover(), { button: 0, pointerId: 1, ...ON_A })
    fireEvent.pointerUp(cover(), { pointerId: 1, ...ON_A })
    const bar = await screen.findByRole('toolbar', { name: 'Actions for h1 · Your orders' })
    expect(screen.queryByRole('complementary', { name: /^Properties of/ })).toBeNull()
    expect(within(bar).getByRole('button', { name: 'Bold' }).getAttribute('aria-pressed'), 'as picked: regular').toBe('false')
    fireEvent.click(within(bar).getByRole('button', { name: 'Properties' }))
    const panel = await screen.findByRole('complementary', { name: 'Properties of h1 · Your orders' })
    // Read again as it is now: bold since.
    await waitFor(() => expect(within(panel).getByRole('button', { name: 'Weight' }).textContent).toBe('Bold'))
    expect(of('element').at(-1)?.path).toEqual([0, 0, 1])
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('complementary', { name: /^Properties of/ })).toBeNull()
    fireEvent.pointerDown(cover(), { button: 0, pointerId: 1, ...ON_A })
    fireEvent.pointerUp(cover(), { pointerId: 1, ...ON_A })
    const again = await screen.findByRole('complementary', { name: 'Properties of h1 · Your orders' })
    fireEvent.click(within(again).getByRole('button', { name: 'Close the properties' }))
    expect(screen.queryByRole('complementary', { name: /^Properties of/ })).toBeNull()
    expect(screen.getByRole('toolbar', { name: 'Actions for h1 · Your orders' })).toBeTruthy()
  })

  test("a double click on words has them typed over in the board at once, its cover lifted; kept, they are written into the board's file; not kept, nothing is", async () => {
    const { onHand, of, say, cover } = await edited()
    fireEvent.doubleClick(cover(), ON_A)
    // From the point double-clicked, in the board's own window.
    await waitFor(() => expect(of('words')).toEqual([{ designs: 'words', path: [0, 0, 1], x: expect.any(Number), y: expect.any(Number) }]))
    expect(of('at').at(-1)).toMatchObject({ edit: true })
    expect(screen.getByText('· Editing text: Enter or Esc saves it')).toBeTruthy()
    expect(cover().className).toContain('pointer-events-none')
    expect(document.querySelector('[data-outline="hover"]'), 'nothing is pointed at through a lifted cover').toBeNull()
    // The keys go to the board while it is typed in, and are the canvas's again after.
    const frame = screen.getByTitle('A · Side')
    expect(document.activeElement).toBe(frame)
    // The person threw the words away: nothing to write.
    say({ designs: 'words', path: [0, 0, 1] })
    expect(document.activeElement).not.toBe(frame)
    expect(screen.queryByText(/Editing text:/)).toBeNull()
    expect(cover().className).not.toContain('pointer-events-none')
    expect(onHand).not.toHaveBeenCalled()

    // Enter types over the words of the element picked, too.
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(of('words')).toHaveLength(2))
    say({ designs: 'words', path: [0, 0, 1], text: 'All orders', html: 'All orders', was: 'Your orders' })
    // Told to the server as the element was before the words changed, so it is found in the file.
    await waitFor(() => expect(onHand).toHaveBeenCalledWith('a.html', { path: [0, 0, 1], tag: 'h1', said: 'Your orders' }, { kind: 'words', text: 'All orders' }))
    // Words of another element than the one picked are no edit of this page's.
    say({ designs: 'words', path: [0, 5], text: 'Not mine', html: 'Not mine', was: 'x' })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(onHand).toHaveBeenCalledTimes(1)
    // A line with a word stressed among its words is written as the line it is now.
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(of('words')).toHaveLength(3))
    say({ designs: 'words', path: [0, 0, 1], html: 'All <em>orders</em>', was: 'All orders' })
    await waitFor(() => expect(onHand).toHaveBeenLastCalledWith('a.html', expect.objectContaining({ path: [0, 0, 1] }), { kind: 'words', html: 'All <em>orders</em>' }))
  })

  test("the panel's Properties set the element's CSS on the board at once, and it is written once the person rests; its Code tab sets all of it", async () => {
    const { onHand, of, click } = await edited()
    const panel = await click()
    expect((within(panel).getByRole('textbox', { name: 'Size' }) as HTMLInputElement).value).toBe('32px')
    expect((within(panel).getByRole('textbox', { name: 'Colour' }) as HTMLInputElement).value).toBe('#ff0000')
    const set = (name: string, value: string) => {
      const field = within(panel).getByRole('textbox', { name })
      fireEvent.change(field, { target: { value } })
      fireEvent.keyDown(field, { key: 'Enter' })
    }
    set('Size', '20px')
    await waitFor(() => expect(of('style')).toHaveLength(1))
    expect(of('style')[0]).toMatchObject({ path: [0, 0, 1], css: 'color: red; font-size: 20px' })
    await waitFor(() => expect((within(panel).getByRole('textbox', { name: 'Size' }) as HTMLInputElement).value).toBe('32px'))
    set('Padding', '8px')
    await waitFor(() => expect(of('style')).toHaveLength(2))
    expect(onHand, 'not written while the person is at it').not.toHaveBeenCalled()
    await waitFor(() => expect(onHand).toHaveBeenCalledTimes(1), { timeout: 2000 })
    expect(onHand).toHaveBeenCalledWith('a.html', { path: [0, 0, 1], tag: 'h1', said: 'Your orders' }, { kind: 'style', css: 'color: red; font-size: 20px; padding: 8px' })

    fireEvent.click(within(panel).getByRole('radio', { name: 'Code' }))
    const code = within(panel).getByRole('textbox', { name: "The element's CSS" }) as HTMLTextAreaElement
    expect(code.value).toBe('color: red;\nfont-size: 20px;\npadding: 8px;')
    fireEvent.change(code, { target: { value: 'color: blue;\nmargin: 0' } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(onHand).toHaveBeenCalledTimes(2), { timeout: 2000 })
    expect(onHand.mock.calls[1]![2]).toEqual({ kind: 'style', css: 'color: blue; margin: 0' })
  })

  test('the element picked is dragged among its siblings: a line where it would go, the canvas not panned; dropped, it is moved and written', async () => {
    const { onHand, of, cover, click } = await edited()
    await click()
    const left = cover().style.left
    fireEvent.pointerDown(cover(), { button: 0, pointerId: 3, ...ON_A })
    fireEvent.pointerMove(cover(), { pointerId: 3, clientX: 600, clientY: 300 })
    await waitFor(() => expect(of('place')).toHaveLength(1))
    expect(of('place')[0]).toMatchObject({ path: [0, 0, 1] })
    await waitFor(() => expect(document.querySelector('[data-place-line]')).toBeTruthy())
    expect(cover().style.left, 'the drag is the element’s, not the canvas’s').toBe(left)
    fireEvent.pointerUp(cover(), { pointerId: 3, clientX: 600, clientY: 300 })
    expect(document.querySelector('[data-place-line]')).toBeNull()
    await waitFor(() => expect(of('move')).toEqual([expect.objectContaining({ path: [0, 0, 1], to: 2 })]))
    await waitFor(() => expect(onHand).toHaveBeenCalledWith('a.html', { path: [0, 0, 1], tag: 'h1', said: 'Your orders' }, { kind: 'move', to: 2 }))
  })

  test('dropped where it is, nothing moves and nothing is written; a press that does not move picks', async () => {
    const { onHand, of, asked, cover, click } = await edited(undefined, 1)
    await click()
    fireEvent.pointerDown(cover(), { button: 0, pointerId: 3, ...ON_A })
    fireEvent.pointerMove(cover(), { pointerId: 3, clientX: 600, clientY: 300 })
    fireEvent.pointerUp(cover(), { pointerId: 3, clientX: 600, clientY: 300 })
    await waitFor(() => expect(of('place').length).toBeGreaterThan(0))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(of('move')).toHaveLength(0)
    expect(onHand).not.toHaveBeenCalled()
    asked.length = 0
    await click()
    await waitFor(() => expect(asked).toEqual([expect.objectContaining({ designs: 'at' })]))
  })

  test('⌘Z takes back the last thing done, a drawing or an edit by hand, in the order done, on the board and in its file; ⇧⌘Z does it again', async () => {
    const canvas = await edited()
    const { onHand, of, click, cover } = canvas
    const z = (shiftKey = false) => fireEvent.keyDown(window, { key: 'z', metaKey: true, shiftKey })
    // Words typed over, then a look set, then a line drawn.
    await typeOver(canvas)
    await waitFor(() => expect(onHand).toHaveBeenCalledTimes(1))
    const panel = await click()
    const size = within(panel).getByRole('textbox', { name: 'Size' })
    fireEvent.change(size, { target: { value: '20px' } })
    fireEvent.keyDown(size, { key: 'Enter' })
    await waitFor(() => expect(onHand).toHaveBeenCalledTimes(2), { timeout: 2000 })
    fireEvent.click(screen.getByRole('button', { name: 'Pen' }))
    HTMLElement.prototype.setPointerCapture = () => {}
    fireEvent.pointerDown(cover(), { button: 0, pointerId: 2, clientX: 600, clientY: 200 })
    fireEvent.pointerMove(cover(), { pointerId: 2, clientX: 680, clientY: 260 })
    fireEvent.pointerUp(cover(), { pointerId: 2, clientX: 680, clientY: 260 })
    expect(document.querySelector('[data-drawn]')).toBeTruthy()

    z()
    expect(document.querySelector('[data-drawn]'), 'the line, drawn last, goes first').toBeNull()
    expect(onHand).toHaveBeenCalledTimes(2)
    z()
    // The look as it was before, set on the board and written into the file.
    await waitFor(() => expect(of('style').at(-1)).toMatchObject({ path: [0, 0, 1], css: 'color: red' }))
    await waitFor(() => expect(onHand).toHaveBeenLastCalledWith('a.html', expect.objectContaining({ path: [0, 0, 1] }), { kind: 'style', css: 'color: red' }))
    z()
    // The words as they were: the board is given them back, and the file, found by the words it has now.
    await waitFor(() => expect(of('line')).toEqual([expect.objectContaining({ path: [0, 0, 1], html: 'Your orders' })]))
    await waitFor(() => expect(onHand).toHaveBeenLastCalledWith('a.html', { path: [0, 0, 1], tag: 'h1', said: 'All orders' }, { kind: 'words', html: 'Your orders' }))
    z()
    expect(onHand, 'nothing left to take back').toHaveBeenCalledTimes(4)

    z(true)
    await waitFor(() => expect(onHand).toHaveBeenLastCalledWith('a.html', { path: [0, 0, 1], tag: 'h1', said: 'Your orders' }, { kind: 'words', text: 'All orders' }))
    z(true)
    await waitFor(() => expect(onHand).toHaveBeenLastCalledWith('a.html', expect.objectContaining({ path: [0, 0, 1] }), { kind: 'style', css: 'color: red; font-size: 20px' }))
    z(true)
    await waitFor(() => expect(document.querySelector('[data-drawn]'), 'the line again, last').toBeTruthy())
    // A new thing done, there is nothing to do again.
    z()
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    await typeOver(canvas)
    await waitFor(() => expect(onHand).toHaveBeenCalledTimes(7))
    z(true)
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(document.querySelector('[data-drawn]')).toBeNull()
    expect(onHand).toHaveBeenCalledTimes(7)
  })

  /** Type over the words of an element, as a person does, and keep them. */
  const typeOver = async ({ say, cover }: Awaited<ReturnType<typeof edited>>) => {
    fireEvent.doubleClick(cover(), ON_A)
    await screen.findByText(/Editing text:/)
    say({ designs: 'words', path: [0, 0, 1], text: 'All orders', html: 'All orders', was: 'Your orders' })
  }

  test("the board is not drawn again for this page's own edits, whichever of them the page reads, and is for anyone else's", async () => {
    // Two edits, each written over the file as the one before left it.
    const answers: HandWritten[] = [
      { ok: true, stamp: '9', was: '2' },
      { ok: true, stamp: '11', was: '9' },
    ]
    const canvas = await edited(async () => answers.shift()!)
    const { onHand, frame, rerender, setHtml } = canvas
    await typeOver(canvas)
    await waitFor(() => expect(onHand).toHaveBeenCalledTimes(1))
    // The panel shows the element as the board has it after the words: then its size is set.
    await waitFor(() => expect(canvas.of('element')).toHaveLength(1))
    fireEvent.click(within(await screen.findByRole('toolbar', { name: 'Actions for h1 · Your orders' })).getByRole('button', { name: 'Properties' }))
    const panel = await screen.findByRole('complementary', { name: 'Properties of h1 · Your orders' })
    await act(async () => void (await new Promise(resolve => setTimeout(resolve, 30))))
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Size' }), { target: { value: '20px' } })
    fireEvent.keyDown(within(panel).getByRole('textbox', { name: 'Size' }), { key: 'Enter' })
    await waitFor(() => expect(onHand).toHaveBeenCalledTimes(2), { timeout: 2000 })
    const drawn = frame.getAttribute('srcdoc')
    const shows = async (stamp: string, html: string) => {
      setHtml(() => html)
      rerender(canvas.canvas(stamp))
      await new Promise(resolve => setTimeout(resolve, 50))
      return screen.getByTitle('A · Side').getAttribute('srcdoc')
    }
    // The page reads the file as the first edit left it only now, after the second: the frame is ahead of that, and stays.
    expect(await shows('9', '<p>After the first</p>'), 'the first edit read late').toBe(drawn)
    expect(await shows('11', '<p>After both</p>'), 'what the frame shows is that already').toBe(drawn)
    expect(screen.getByTitle('A · Side')).toBe(frame)
    // The agent, or a teammate, wrote the board since.
    expect(await shows('12', '<p>Rewritten</p>')).toContain('<p>Rewritten</p>')
  })

  test("an edit written over someone else's change, which this page had not read, has the board drawn again as its file is", async () => {
    const canvas = await edited(async () => ({ ok: true, stamp: '21', was: '20' }))
    await typeOver(canvas)
    await waitFor(() => expect(canvas.onHand).toHaveBeenCalled())
    canvas.setHtml(() => '<p>Theirs and mine</p>')
    canvas.rerender(canvas.canvas('21'))
    await waitFor(() => expect(screen.getByTitle('A · Side').getAttribute('srcdoc')).toContain('<p>Theirs and mine</p>'))
  })

  test('an edit the file refuses is said, and the board is drawn again as its file has it', async () => {
    const canvas = await edited(async () => ({ ok: false, error: 'Cannot edit this part by hand.' }))
    const { frame } = canvas
    await typeOver(canvas)
    expect(await screen.findByText('Cannot edit this part by hand.')).toBeTruthy()
    await waitFor(() => expect(screen.getByTitle('A · Side')).not.toBe(frame))
    expect(screen.queryByRole('complementary', { name: /^Properties of/ })).toBeNull()
  })

  test('a board written by someone else while its words are typed over is drawn again, its cover back', async () => {
    const canvas = await edited()
    fireEvent.doubleClick(canvas.cover(), ON_A)
    await screen.findByText(/Editing text:/)
    canvas.setHtml(() => '<p>The agent wrote it meanwhile</p>')
    canvas.rerender(canvas.canvas('50'))
    await waitFor(() => expect(screen.getByTitle('A · Side').getAttribute('srcdoc')).toContain('The agent wrote it meanwhile'))
    await waitFor(() => expect(screen.queryByText(/Editing text:/)).toBeNull())
    expect(canvas.cover().className).not.toContain('pointer-events-none')
  })

  test('a canvas that is looked at only edits nothing: Select picks, and a double click hands the board over', async () => {
    const host = designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={{ projectId: 'p', folder: '2026-12-11_cart' }} fitKey="cart" />, host)
    await screen.findByTitle('A · Side')
    fireEvent.doubleClick(document.querySelector('[data-board-cover="a.html"]')!, ON_A)
    expect(screen.getByText('· In use: Esc to leave')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Use A · Side/ })).toBeNull()
  })
})
