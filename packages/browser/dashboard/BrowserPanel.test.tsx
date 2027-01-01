import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ACTED, CONSOLE, CURSOR, FRAME, PULSE, SELECTED, STATE, streamPart, type ConsoleLine } from '../src/stream.js'

/** The session's live screen, as sessions' shared part reaches it: the last {@link dashboard} answers. */
const live = vi.hoisted(() => ({ watchScreen: vi.fn(), sendToScreen: vi.fn() }))
vi.mock('@openagt/sessions/parts', () => live)
const { BrowserPanel } = await import('./BrowserPanel.js')

// The Browser pane over a faked live screen: `watchScreen` answers a stream the test writes to,
// `sendToScreen` records what the person did. jsdom draws nothing, so a picture is a stub of the
// size the test says, and the canvas is given a place on the page.

const context = { files: new Set<string>(), toggle() {} }

function dashboard() {
  let feed: ReadableStreamDefaultController<Uint8Array> | undefined
  const watched: AbortSignal[] = []
  const sent: unknown[] = []
  let open = true
  let cancelled = 0
  live.watchScreen.mockReset().mockImplementation(async (_project: string, _agent: string, signal: AbortSignal) => {
    watched.push(signal)
    if (!open) return undefined
    return new ReadableStream<Uint8Array>({ start: controller => void (feed = controller), cancel: () => void cancelled++ })
  })
  live.sendToScreen.mockReset().mockImplementation(async (_project: string, _agent: string, input: unknown) => {
    sent.push(input)
    return true
  })
  return {
    watched,
    sent,
    browser(isOpen: boolean) {
      open = isOpen
    },
    cancelled: () => cancelled,
    async raw(bytes: Uint8Array) {
      await act(async () => {
        feed!.enqueue(bytes)
        await new Promise(resolve => setTimeout(resolve, 0))
      })
    },
    says(kind: number, bytes: Uint8Array) {
      return this.raw(streamPart(kind, bytes))
    },
    async ends() {
      await act(async () => {
        feed!.close()
        await new Promise(resolve => setTimeout(resolve, 0))
      })
    },
  }
}

/** A copy or a paste as the browser makes one, with a clipboard of its own: jsdom has none. */
function clipboardEvent(type: 'copy' | 'paste', text = ''): Event & { clipboardData: DataTransfer } {
  const held = new Map<string, string>(text ? [['text/plain', text]] : [])
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (kind: string) => held.get(kind) ?? '', setData: (kind: string, value: string) => void held.set(kind, value) },
  })
  return event as Event & { clipboardData: DataTransfer }
}

/** The start of a JPEG that says it is a picture of this size. */
const jpeg = (width = 1280, height = 800) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03])
const state = (url: string) => new TextEncoder().encode(JSON.stringify({ url, title: 'A page' }))
const line = (n: number, level: ConsoleLine['level'], text: string, where?: string, errors?: number) => new TextEncoder().encode(JSON.stringify({ n, at: 1_767_322_245_000, level, text, where, errors }))
const show = (props: { agentId?: string; activity?: number } = { agentId: 'run-1' }) => <BrowserPanel projectId="p" context={context} {...props} />

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1280, height: 800, close() {} })))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} } as never)
  // The picture is shown at half its size, 40 from the left and 100 from the top.
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 40, top: 100, width: 640, height: 400 } as DOMRect)
})

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test('with no browser yet, the pane shows a globe, "No browser yet" and its sentence in grey under it; the address box hints "Search or enter URL"', async () => {
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  const title = screen.getByText('No browser yet')
  const sentence = screen.getByText('No browser is open in this session. When the agent opens one, it shows here, live.')
  expect(title.previousElementSibling!.tagName.toLowerCase()).toBe('svg')
  expect(title.previousElementSibling!.getAttribute('class')).toContain('lucide-globe')
  expect(title.nextElementSibling).toBe(sentence)
  expect(sentence.className).toContain('text-muted-foreground')
  expect(title.className).not.toContain('text-muted-foreground')
  expect(screen.getByLabelText('Address').getAttribute('placeholder')).toBe('Search or enter URL')
})

test('the pane shows the browser live: the address, the picture, and the mouse goes to the page where it was moved', async () => {
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalledWith('p', 'run-1', expect.any(AbortSignal)))
  expect(screen.getByText(/No browser is open/)).toBeTruthy()

  await world.says(STATE, state('http://localhost:3000/'))
  await world.says(PULSE, new Uint8Array(0))
  await world.says(FRAME, jpeg())
  const view = await screen.findByRole('img', { name: "The agent's browser" })
  expect((screen.getByLabelText('Address') as HTMLInputElement).value).toBe('http://localhost:3000/')
  expect(screen.queryByText(/No browser is open/)).toBeNull()

  // The mouse is passed on as a mouse: a press and a release in one place are the page's click.
  fireEvent.pointerDown(view, { pointerId: 1, pointerType: 'mouse', clientX: 40 + 100, clientY: 100 + 50, detail: 1 })
  fireEvent.pointerUp(view, { pointerId: 1, pointerType: 'mouse', clientX: 40 + 100, clientY: 100 + 50, detail: 1 })
  expect(world.sent).toEqual([
    { type: 'down', x: 200, y: 100, clicks: 1 },
    { type: 'up', x: 200, y: 100, clicks: 1 },
  ])

  fireEvent.keyDown(view, { key: 'a' })
  fireEvent.keyDown(view, { key: 'Enter' })
  fireEvent.keyDown(view, { key: 'c', metaKey: true })
  fireEvent.keyDown(view, { key: 'Shift' })
  fireEvent.wheel(view, { clientX: 40, clientY: 100, deltaY: 30 })
  expect(world.sent.slice(2)).toEqual([{ type: 'text', text: 'a' }, { type: 'key', key: 'Enter' }, { type: 'scroll', x: 0, y: 0, deltaY: 60 }])
})

test('a press of the right or the middle button is no click on the page', async () => {
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await world.says(FRAME, jpeg())
  const view = await screen.findByRole('img', { name: "The agent's browser" })
  for (const button of [1, 2]) {
    fireEvent.pointerDown(view, { pointerId: 1, pointerType: 'mouse', button, clientX: 140, clientY: 150, detail: 1 })
    fireEvent.pointerUp(view, { pointerId: 1, pointerType: 'mouse', button, clientX: 140, clientY: 150, detail: 1 })
  }
  expect(world.sent.filter(input => ['down', 'up'].includes((input as { type: string }).type))).toEqual([])
})

test('the mouse hovers, drags and leaves, and the pointer takes the shape the page gives it', async () => {
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await world.says(FRAME, jpeg())
  const view = await screen.findByRole('img', { name: "The agent's browser" })

  // Moving over the picture is a move on the page, so what is under it hovers.
  fireEvent.pointerMove(view, { pointerId: 1, pointerType: 'mouse', clientX: 40 + 10, clientY: 100 + 10 })
  expect(world.sent).toEqual([{ type: 'move', x: 20, y: 20, held: false }])

  // The page says the pointer is a hand there: the picture shows a hand.
  await world.says(CURSOR, new TextEncoder().encode(JSON.stringify({ cursor: 'pointer' })))
  expect(view.style.cursor).toBe('pointer')
  // What a page says is not a style of its own choosing.
  await world.says(CURSOR, new TextEncoder().encode(JSON.stringify({ cursor: 'url(http://evil.test/x.png), pointer' })))
  expect(view.style.cursor).toBe('pointer')

  // A press, then a move: the page is told the button is down, so a drag drags.
  fireEvent.pointerDown(view, { pointerId: 1, pointerType: 'mouse', clientX: 40 + 10, clientY: 100 + 10, detail: 1 })
  fireEvent.pointerMove(view, { pointerId: 1, pointerType: 'mouse', clientX: 40 + 60, clientY: 100 + 10 })
  await waitFor(() => expect(world.sent.at(-1)).toEqual({ type: 'move', x: 120, y: 20, held: true }))
  fireEvent.pointerUp(view, { pointerId: 1, pointerType: 'mouse', clientX: 40 + 60, clientY: 100 + 10, detail: 1 })
  expect(world.sent.at(-1)).toEqual({ type: 'up', x: 120, y: 20, clicks: 1 })
  // Two presses in a row are said to be two, so a word is selected as it would be anywhere.
  fireEvent.pointerDown(view, { pointerId: 1, pointerType: 'mouse', clientX: 40 + 60, clientY: 100 + 10, detail: 2 })
  expect(world.sent.at(-1)).toEqual({ type: 'down', x: 120, y: 20, clicks: 2 })
  fireEvent.pointerUp(view, { pointerId: 1, pointerType: 'mouse', clientX: 40 + 60, clientY: 100 + 10, detail: 2 })

  // The pointer left the picture: the page hovers over nothing, and a pointer still held does not.
  fireEvent.pointerLeave(view, { pointerId: 1, pointerType: 'mouse' })
  expect(world.sent.at(-1)).toEqual({ type: 'leave' })
  fireEvent.pointerDown(view, { pointerId: 1, pointerType: 'mouse', clientX: 40, clientY: 100, detail: 1 })
  fireEvent.pointerLeave(view, { pointerId: 1, pointerType: 'mouse' })
  expect(world.sent.at(-1)).toEqual({ type: 'down', x: 0, y: 0, clicks: 1 })
})

test('what the page has selected is copied out, what is pasted goes in, and select-all is a command', async () => {
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await world.says(FRAME, jpeg())
  const view = await screen.findByRole('img', { name: "The agent's browser" })

  // Nothing selected in the page: a copy is the browser's own, and takes nothing from here.
  const empty = clipboardEvent('copy')
  fireEvent(view, empty)
  expect(empty.defaultPrevented).toBe(false)

  // The browser says what the page has selected; a copy hands exactly that to this browser.
  await world.says(SELECTED, new TextEncoder().encode(JSON.stringify({ text: 'hunter2' })))
  const copy = clipboardEvent('copy')
  fireEvent(view, copy)
  expect(copy.clipboardData!.getData('text/plain')).toBe('hunter2')
  expect(copy.defaultPrevented).toBe(true)

  // What this browser has on its clipboard goes into the page as typing, where its cursor is.
  const paste = clipboardEvent('paste', 'from the password manager')
  fireEvent(view, paste)
  expect(world.sent.at(-1)).toEqual({ type: 'text', text: 'from the password manager' })
  expect(paste.defaultPrevented).toBe(true)

  // Select-all is the page's, not the dashboard's; every other key with a hold on it is not.
  fireEvent.keyDown(view, { key: 'a', metaKey: true })
  expect(world.sent.at(-1)).toEqual({ type: 'selectAll' })
  fireEvent.keyDown(view, { key: 'r', metaKey: true })
  fireEvent.keyDown(view, { key: 'a', metaKey: true, altKey: true })
  expect(world.sent.filter(input => (input as { type: string }).type === 'selectAll')).toHaveLength(1)
})

test('on a Mac, a character typed with Option goes into the page; elsewhere a key held with Alt is the browser’s', async () => {
  const world = dashboard()
  render(show())
  await world.says(STATE, state('http://localhost:3000/'))
  await world.says(PULSE, new Uint8Array(0))
  await world.says(FRAME, jpeg())
  const view = await screen.findByRole('img', { name: "The agent's browser" })
  const platform = vi.spyOn(navigator, 'platform', 'get')
  try {
    platform.mockReturnValue('MacIntel')
    fireEvent.keyDown(view, { key: '@', code: 'KeyL', altKey: true })
    expect(world.sent).toEqual([{ type: 'text', text: '@' }])
    // Half a character: the key that comes after it types it.
    fireEvent.keyDown(view, { key: 'Dead', code: 'KeyE', altKey: true })
    fireEvent.keyDown(view, { key: 'ArrowLeft', altKey: true })
    platform.mockReturnValue('Win32')
    fireEvent.keyDown(view, { key: 'l', code: 'KeyL', altKey: true })
    expect(world.sent).toHaveLength(1)
  } finally {
    platform.mockRestore()
  }
})

test('Esc in the address is the field’s own: it does not stop the agent', () => {
  dashboard()
  render(show())
  expect(screen.getByLabelText('Address').closest('[data-own-escape]')).toBeTruthy()
})

test("the agent's own pointer is drawn where it last acted, and goes with the page", async () => {
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await world.says(STATE, state('http://a.test/'))
  await world.says(FRAME, jpeg())
  await screen.findByRole('img', { name: "The agent's browser" })
  expect(screen.queryByText('agent clicked')).toBeNull()

  await world.says(ACTED, new TextEncoder().encode(JSON.stringify({ x: 200, y: 100, act: 'click' })))
  expect(screen.getByText('agent clicked')).toBeTruthy()
  await world.says(ACTED, new TextEncoder().encode(JSON.stringify({ x: 200, y: 100, act: 'type' })))
  expect(screen.getByText('agent typed')).toBeTruthy()
  // A point no picture holds is no point at all.
  await world.says(ACTED, new TextEncoder().encode(JSON.stringify({ x: -5, y: 100, act: 'click' })))
  expect(screen.getByText('agent typed')).toBeTruthy()

  // Another page: where the agent acted is nowhere on it.
  await world.says(STATE, state('http://a.test/two'))
  expect(screen.queryByText(/^agent /)).toBeNull()
})

test('the address bar goes where the person says, and is not overwritten while they type', async () => {
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await world.says(STATE, state('http://a.test/'))
  await world.says(FRAME, jpeg())

  const address = screen.getByLabelText('Address') as HTMLInputElement
  fireEvent.focus(address)
  fireEvent.change(address, { target: { value: 'example.test/page' } })
  await world.says(STATE, state('http://a.test/moved'))
  expect(address.value).toBe('example.test/page')
  fireEvent.submit(address.closest('form')!)
  expect(world.sent).toEqual([{ type: 'navigate', url: 'http://example.test/page' }])

  fireEvent.click(screen.getByLabelText('Back'))
  fireEvent.click(screen.getByLabelText('Forward'))
  fireEvent.click(screen.getByLabelText('Reload'))
  expect(world.sent.slice(1)).toEqual([{ type: 'back' }, { type: 'forward' }, { type: 'reload' }])
})

test('a picture too large to be a browser\'s is not drawn, and bytes that are no screen drop the stream', async () => {
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalledTimes(1))
  // Its size is read off its header: a picture that says it is too large, and bytes that are no
  // JPEG, are never handed to the decoder.
  await world.says(FRAME, jpeg(50_000, 800))
  await world.says(FRAME, new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
  expect(createImageBitmap).not.toHaveBeenCalled()
  expect(screen.getByText(/No browser is open/)).toBeTruthy()

  // A message that says it is four gigabytes long: the stream is let go, never kept.
  const huge = new Uint8Array(5)
  huge[0] = FRAME
  new DataView(huge.buffer).setUint32(1, 0xffffffff)
  await world.raw(huge)
  expect(world.watched[0]!.aborted).toBe(false)
  expect(world.cancelled()).toBe(1)
})

test('with no browser open the pane says so and asks again; a closed pane stops asking and lets the stream go', async () => {
  vi.useFakeTimers()
  const world = dashboard()
  world.browser(false)
  const { unmount, rerender } = render(show())
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
  expect(live.watchScreen).toHaveBeenCalledTimes(1)
  expect(screen.getByText(/No browser is open/)).toBeTruthy()
  expect((screen.getByLabelText('Address') as HTMLInputElement).disabled).toBe(true)

  await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)))
  expect(live.watchScreen).toHaveBeenCalledTimes(2)

  // The agent did something: it is asked at once, not at the next turn of the clock.
  rerender(show({ agentId: 'run-1', activity: 5 }))
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
  expect(live.watchScreen).toHaveBeenCalledTimes(3)

  world.browser(true)
  await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)))
  expect(live.watchScreen).toHaveBeenCalledTimes(4)
  expect(world.watched.at(-1)!.aborted).toBe(false)
  unmount()
  expect(world.watched.at(-1)!.aborted).toBe(true)
  await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)))
  expect(live.watchScreen).toHaveBeenCalledTimes(4)
})

test('a browser that closes leaves the pane saying so; a page with no session has no browser', async () => {
  const world = dashboard()
  const { rerender } = render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await world.says(FRAME, jpeg())
  await screen.findByRole('img', { name: "The agent's browser" })
  world.browser(false)
  await world.ends()
  expect(screen.getByText(/No browser is open/)).toBeTruthy()

  rerender(show({}))
  expect(screen.getByText('Open a session to see its browser.')).toBeTruthy()
})

test('where the pointer is a finger, a field takes the typing and a drag scrolls the page', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }))
  const world = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  expect(screen.queryByLabelText('Type into the page')).toBeNull()
  await world.says(FRAME, jpeg())

  const field = await screen.findByLabelText('Type into the page')
  fireEvent.change(field, { target: { value: 'h' } })
  expect((field as HTMLInputElement).value).toBe('')
  fireEvent.keyDown(field, { key: 'Enter' })
  fireEvent.keyDown(field, { key: 'Backspace' })
  expect(world.sent).toEqual([{ type: 'text', text: 'h' }, { type: 'key', key: 'Enter' }, { type: 'key', key: 'Backspace' }])

  // A finger moved up 50 scrolls the page down by 100 of its own pixels: the picture is at half size.
  const view = screen.getByRole('img', { name: "The agent's browser" })
  fireEvent.pointerDown(view, { pointerId: 1, pointerType: 'touch', clientX: 140, clientY: 300 })
  fireEvent.pointerMove(view, { pointerId: 1, pointerType: 'touch', clientX: 140, clientY: 297 })
  fireEvent.pointerMove(view, { pointerId: 1, pointerType: 'touch', clientX: 140, clientY: 250 })
  fireEvent.pointerUp(view, { pointerId: 1, pointerType: 'touch', clientX: 140, clientY: 250 })
  fireEvent.pointerMove(view, { pointerId: 1, pointerType: 'touch', clientX: 140, clientY: 100 })
  expect(world.sent.slice(3)).toEqual([{ type: 'scroll', x: 200, y: 300, deltaY: 100 }])

  // A finger that stayed where it landed is a click there, and no move of a mouse.
  fireEvent.pointerDown(view, { pointerId: 2, pointerType: 'touch', clientX: 140, clientY: 300 })
  fireEvent.pointerMove(view, { pointerId: 2, pointerType: 'touch', clientX: 142, clientY: 302 })
  fireEvent.pointerUp(view, { pointerId: 2, pointerType: 'touch', clientX: 142, clientY: 302 })
  expect(world.sent.slice(4)).toEqual([
    { type: 'down', x: 204, y: 404, clicks: 1 },
    { type: 'up', x: 204, y: 404, clicks: 1 },
  ])
})

test('the console is under the picture, behind a bar that is closed at first and counts the page\'s errors', async () => {
  const world = dashboard()
  const { unmount } = render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: /Console/ })).toBeNull()

  await world.says(FRAME, jpeg())
  const bar = await screen.findByRole('button', { name: 'Console' })
  expect(bar.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByRole('log')).toBeNull()

  await world.says(CONSOLE, line(1, 'went', 'http://a.test/'))
  await world.says(CONSOLE, line(2, 'log', 'hello'))
  await world.says(CONSOLE, line(3, 'error', 'Uncaught TypeError: boom\n    at run', 'http://a.test/app.js:3'))
  expect(screen.getByRole('button', { name: 'Console, 1 error' })).toBe(bar)
  await world.says(CONSOLE, line(4, 'error', 'Failed to load resource'))
  expect(screen.getByRole('button', { name: 'Console, 2 errors' })).toBe(bar)

  fireEvent.click(bar)
  expect(bar.getAttribute('aria-expanded')).toBe('true')
  const log = screen.getByRole('log', { name: "The page's console" })
  expect([...log.children].map(row => row.textContent!.replace(/^\d\d:\d\d:\d\d/, ''))).toEqual([
    'http://a.test/',
    'hello',
    'error: Uncaught TypeError: boom\n    at run http://a.test/app.js:3',
    'error: Failed to load resource',
  ])
  expect(log.children[2]!.className).toContain('text-danger')
  // Where the page went is a row of its own kind: a line the page says, whatever its text, is not one.
  expect([...log.children].map(row => row.hasAttribute('data-went'))).toEqual([true, false, false, false])
  expect(log.children[0]!.querySelector('[aria-label="Went to"]')).toBeTruthy()

  // The count is the page's the browser is on: going to another address starts it again, and empties nothing.
  await world.says(CONSOLE, line(5, 'went', 'http://a.test/two'))
  expect(screen.getByRole('button', { name: 'Console' })).toBe(bar)
  expect(log.children).toHaveLength(5)
  await world.says(CONSOLE, line(6, 'warning', 'careful'))
  expect(log.lastElementChild!.className).toContain('text-warning')
  expect(screen.getByRole('button', { name: 'Console' })).toBe(bar)
  // A tab the agent came back to had errors already: they are the page's, and are counted.
  await world.says(CONSOLE, line(7, 'went', 'http://a.test/', undefined, 2))
  expect(screen.getByRole('button', { name: 'Console, 2 errors' })).toBe(bar)
  await world.says(CONSOLE, line(8, 'error', 'one more'))
  expect(screen.getByRole('button', { name: 'Console, 3 errors' })).toBe(bar)

  // Left open, it is open the next time the tab is; closed again, it is closed.
  unmount()
  const again = dashboard()
  const second = render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await again.says(FRAME, jpeg())
  expect(await screen.findByText('The page has said nothing.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Console' }))
  second.unmount()
  const third = dashboard()
  render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await third.says(FRAME, jpeg())
  expect((await screen.findByRole('button', { name: 'Console' })).getAttribute('aria-expanded')).toBe('false')
})

test('a console line is shown once, in its order; what is no line is not shown; a new stream begins the console again', async () => {
  localStorage.setItem('oa.browser-console', '1')
  const world = dashboard()
  const { rerender } = render(show())
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalled())
  await world.says(FRAME, jpeg())
  const rows = () => [...screen.getByRole('log').children].map(row => row.textContent!.replace(/^\d\d:\d\d:\d\d/, ''))

  await world.says(CONSOLE, line(7, 'log', 'seventh'))
  await world.says(CONSOLE, line(7, 'log', 'seventh, again'))
  await world.says(CONSOLE, line(3, 'log', 'an old one'))
  await world.says(CONSOLE, new TextEncoder().encode('{"n":8,"at":1,"level":"loud","text":"no level of a console"}'))
  await world.says(CONSOLE, new TextEncoder().encode('<script>alert(1)</script>'))
  await world.says(CONSOLE, line(9, 'info', '<b>not markup</b>'))
  expect(rows()).toEqual(['seventh', '<b>not markup</b>'])
  expect(screen.getByRole('log').querySelector('b')).toBeNull()

  // More lines than a browser keeps: the oldest go.
  const many = Array.from({ length: 600 }, (_, i) => streamPart(CONSOLE, line(10 + i, 'log', `line ${10 + i}`)))
  await world.raw(new Uint8Array(many.flatMap(part => [...part])))
  expect(rows()).toHaveLength(500)
  expect(rows().at(-1)).toBe('line 609')

  // The stream ends and another begins, the browser's kept lines first: numbers start where that browser's do.
  await world.ends()
  rerender(show({ agentId: 'run-1', activity: 5 }))
  await waitFor(() => expect(live.watchScreen).toHaveBeenCalledTimes(2))
  await world.says(FRAME, jpeg())
  await world.says(CONSOLE, line(1, 'log', 'a new browser'))
  expect(rows()).toEqual(['a new browser'])
})
