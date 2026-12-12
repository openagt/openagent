import { afterEach, describe, expect, test } from 'vitest'
import { boardSays, bridgeScript, type BoardSays, type CanvasAsks } from '../src/bridge.js'

// The bridge as it runs in a board: its script in a frame's page, asked as the canvas asks it, and
// answering the frame's parent. jsdom lays nothing out, so each element's box is the one its
// `data-box` says ("x y w h"), the page is 1000 by 600, and the element at a point is the innermost
// whose box holds it.

const frames: HTMLIFrameElement[] = []
afterEach(() => {
  for (const frame of frames.splice(0)) frame.remove()
})

function board(body: string) {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  frames.push(frame)
  const page = frame.contentWindow! as Window & typeof globalThis
  page.document.body.innerHTML = body
  const boxOf = (el: Element) => {
    const [x = 0, y = 0, w = 0, h = 0] = (el.getAttribute('data-box') ?? '').split(' ').map(Number)
    return { x, y, w, h }
  }
  page.Element.prototype.getBoundingClientRect = function (this: Element) {
    const { x, y, w, h } = boxOf(this)
    return { x, y, width: w, height: h, left: x, top: y, right: x + w, bottom: y + h, toJSON: () => ({}) }
  }
  Object.defineProperty(page.document.documentElement, 'scrollWidth', { value: 1000 })
  Object.defineProperty(page.document.documentElement, 'scrollHeight', { value: 600 })
  page.document.elementFromPoint = (x: number, y: number) => {
    const holding = [...page.document.body.querySelectorAll('[data-box]')].filter(el => {
      const box = boxOf(el)
      return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h
    })
    return holding[holding.length - 1] ?? page.document.body
  }
  const said: BoardSays[] = []
  const hears = (event: MessageEvent) => {
    const says = boardSays(event.data)
    if (says) said.push(says)
  }
  // What the board says to its parent, checked as the canvas checks it.
  const parent = { postMessage: (data: unknown) => hears({ data } as MessageEvent) }
  Object.defineProperty(page, 'parent', { value: parent })
  page.eval(bridgeScript(undefined).replace(/^<script[^>]*>/, '').replace(/<\/script>$/, ''))
  const ask = (asked: CanvasAsks) => {
    said.length = 0
    const event = new page.Event('message') as Event & { data?: unknown; source?: unknown }
    event.data = asked
    event.source = parent
    page.dispatchEvent(event)
    return said[said.length - 1]
  }
  /** The answer to an ask of an element: what it is, by its label and its path. */
  const at = (asked: CanvasAsks) => {
    const answer = ask(asked)
    if (answer?.designs !== 'at') throw new Error(`no answer: ${JSON.stringify(answer)}`)
    return { label: answer.element?.label, path: answer.hand?.path, edit: answer.edit, hand: answer.hand }
  }
  return { page, ask, at, said }
}

// A page as an agent writes one: a wrapper as big as the page, a bar with a title and a button, a list of three rows.
const PAGE = `
  <div class="app" data-box="0 0 1000 600">
    <header data-box="0 0 1000 80">
      <h1 data-box="20 20 300 40">Your orders</h1>
      <button data-box="800 20 120 40" style="color: red">Pay <b data-box="840 30 40 20">now</b></button>
    </header>
    <ul data-box="0 100 1000 300">
      <li data-box="0 100 1000 100">One</li>
      <li data-box="0 200 1000 100">Two</li>
      <li data-box="0 300 1000 100">Three</li>
    </ul>
  </div>`

describe('the bridge, picking by levels', () => {
  test('a click picks the outermost thing under the pointer, a wrapper as big as the page being none; the comment tool, the innermost', () => {
    const { at } = board(PAGE)
    expect(at({ designs: 'at', ask: 1, x: 850, y: 40, level: 'click' })).toMatchObject({ label: 'header · Your orders Pay now', path: [0, 0] })
    expect(at({ designs: 'at', ask: 2, x: 850, y: 40 })).toMatchObject({ label: 'b · now', path: [0, 0, 1, 0] })
    // Where there is the wrapper alone, it is what is picked.
    expect(at({ designs: 'at', ask: 3, x: 500, y: 500, level: 'click' })).toMatchObject({ label: expect.stringMatching(/^div · /), path: [0] })
  })

  test('a double click goes one level deeper into what is picked, each time; on words alone it has them typed over', () => {
    const { at } = board(PAGE)
    const deeper = (from: number[] | undefined) => at({ designs: 'at', ask: 1, x: 850, y: 40, level: 'deeper', ...(from ? { from } : {}) })
    expect(deeper(undefined).path, 'nothing picked: the outermost').toEqual([0, 0])
    expect(deeper([0, 0]).path).toEqual([0, 0, 1])
    expect(deeper([0, 0, 1])).toMatchObject({ path: [0, 0, 1, 0], edit: undefined })
    expect(deeper([0, 0, 1, 0]), 'the innermost, of words alone').toMatchObject({ path: [0, 0, 1, 0], edit: true })
    // The button holds an element: its words are not typed over as one.
    expect(at({ designs: 'at', ask: 2, x: 810, y: 25, level: 'deeper', from: [0, 0, 1] })).toMatchObject({ path: [0, 0, 1], edit: undefined })
    // What is picked is not under the pointer: the outermost there.
    expect(at({ designs: 'at', ask: 3, x: 500, y: 250, level: 'deeper', from: [0, 0, 1] }).path).toEqual([0, 1])
  })

  test('a click keeps what is picked while the pointer is on it, picks the thing beside it at its level, else the outermost', () => {
    const { at } = board(PAGE)
    const click = (x: number, y: number, from: number[]) => at({ designs: 'at', ask: 1, x, y, level: 'click', from }).path
    expect(click(850, 40, [0, 0, 1]), 'on it').toEqual([0, 0, 1])
    expect(click(100, 40, [0, 0, 1]), 'beside it: the title').toEqual([0, 0, 0])
    expect(click(500, 250, [0, 1, 0]), 'beside it: the second row').toEqual([0, 1, 1])
    expect(click(500, 250, [0, 0, 1]), 'elsewhere').toEqual([0, 1])
  })

  test('an element is told for editing: its tag, its words, its own CSS, how it is drawn', () => {
    const { at } = board(PAGE)
    expect(at({ designs: 'element', ask: 1, path: [0, 0, 1] }).hand).toMatchObject({ path: [0, 0, 1], tag: 'button', words: false, said: 'Pay now', css: 'color: red' })
    expect(at({ designs: 'element', ask: 2, path: [0, 0, 0] }).hand).toMatchObject({ tag: 'h1', words: true, said: 'Your orders', css: '' })
    expect(at({ designs: 'element', ask: 3, path: [0, 7] }), 'no such element').toMatchObject({ label: undefined, path: undefined })
  })
})

describe('the bridge, editing by hand', () => {
  test("an element's own CSS is set, and taken away", () => {
    const { at, page } = board(PAGE)
    const h1 = page.document.querySelector('h1')!
    expect(at({ designs: 'style', ask: 1, path: [0, 0, 0], css: 'color: blue; font-size: 30px' }).hand?.css).toBe('color: blue; font-size: 30px')
    expect(h1.getAttribute('style')).toBe('color: blue; font-size: 30px')
    expect(at({ designs: 'style', ask: 2, path: [0, 0, 0], css: '' }).hand?.css).toBe('')
    expect(h1.hasAttribute('style')).toBe(false)
  })

  test('words are typed over in place: Enter keeps them, and says them; Escape puts the old ones back', () => {
    const { ask, page, said } = board(PAGE)
    const h1 = page.document.querySelector('h1')!
    const key = (name: string) => h1.dispatchEvent(new page.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    ask({ designs: 'words', path: [0, 0, 0] })
    // Words alone, where the browser has that (jsdom has not).
    expect(h1.getAttribute('contenteditable')).toMatch(/^(plaintext-only|true)$/)
    h1.textContent = 'All orders'
    key('Enter')
    h1.dispatchEvent(new page.Event('blur'))
    expect(said).toEqual([{ designs: 'words', path: [0, 0, 0], text: 'All orders' }])
    expect(h1.hasAttribute('contenteditable')).toBe(false)

    ask({ designs: 'words', path: [0, 0, 0] })
    h1.textContent = 'Thrown away'
    key('Escape')
    expect(said, 'no words: nothing to write').toEqual([{ designs: 'words', path: [0, 0, 0] }])
    expect(h1.textContent).toBe('All orders')
    // An element that holds more than words is not typed over.
    ask({ designs: 'words', path: [0, 0] })
    expect(page.document.querySelector('header')!.hasAttribute('contenteditable')).toBe(false)
  })

  test('a dragged element is placed among its siblings by where it is dropped, a line there; and moved', () => {
    const { ask, at, page } = board(PAGE)
    const rows = () => [...page.document.querySelectorAll('li')].map(li => li.textContent)
    // The first row dropped under the middle of the last: after it, the line along the last one's foot.
    expect(ask({ designs: 'place', ask: 1, path: [0, 1, 0], x: 500, y: 380 })).toEqual({ designs: 'place', ask: 1, to: 2, line: { x: 0, y: 399, w: 1000, h: 3 } })
    // Dropped over the top half of the second row: before it, which is where it is.
    expect(ask({ designs: 'place', ask: 2, path: [0, 1, 0], x: 500, y: 220 })).toMatchObject({ to: 0, line: { y: 199 } })
    expect(ask({ designs: 'place', ask: 3, path: [0, 1, 2], x: 500, y: 120 })).toMatchObject({ to: 0, line: { y: 99 } })
    expect(at({ designs: 'move', ask: 4, path: [0, 1, 0], to: 2 }).path).toEqual([0, 1, 2])
    expect(rows()).toEqual(['Two', 'Three', 'One'])
    expect(at({ designs: 'move', ask: 5, path: [0, 1, 2], to: 1 }).path).toEqual([0, 1, 1])
    expect(rows()).toEqual(['Two', 'One', 'Three'])
  })

  test('things side by side are placed by the pointer’s left and right', () => {
    const { ask } = board(PAGE)
    // The title dropped right of the button's middle: after it.
    expect(ask({ designs: 'place', ask: 1, path: [0, 0, 0], x: 900, y: 40 })).toEqual({ designs: 'place', ask: 1, to: 1, line: { x: 919, y: 20, w: 3, h: 40 } })
    // The button dropped left of the title's middle, and lower than it: before it, the height not counting.
    expect(ask({ designs: 'place', ask: 2, path: [0, 0, 1], x: 100, y: 45 })).toEqual({ designs: 'place', ask: 2, to: 0, line: { x: 19, y: 20, w: 3, h: 40 } })
  })

  test('a screen the bridge boxed counts as the file has it: its box is no child of its own, and the screen is picked whole, not edited', () => {
    const { at, page } = board('<main data-box="0 0 400 300"><div data-screen="390x844" data-box="0 0 390 300"><p data-box="10 10 100 20">Hi</p></div><p data-box="0 310 100 20">After</p></main>')
    expect(page.document.querySelector('[data-designs-screen]')).toBeTruthy()
    expect(at({ designs: 'at', ask: 1, x: 20, y: 15, level: 'click' }).path).toEqual([0])
    // One level deeper is the screen itself, not the box around it; its size is the bridge's, not its file's CSS, so it is not edited.
    expect(at({ designs: 'at', ask: 1, x: 20, y: 15, level: 'deeper', from: [0] })).toMatchObject({ label: 'div · Hi', path: undefined })
    expect(at({ designs: 'element', ask: 2, path: [0, 1] })).toMatchObject({ label: 'p · After', path: [0, 1] })
    expect(at({ designs: 'element', ask: 3, path: [0, 0, 0] }), 'what is in the screen is where its file has it').toMatchObject({ label: 'p · Hi', path: [0, 0, 0] })
  })
})
