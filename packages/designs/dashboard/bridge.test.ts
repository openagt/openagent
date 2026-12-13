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
    <nav data-box="0 420 100 40"><a href="#a">Menu</a><button onclick="go()">Go</button></nav>
  </div>`

describe('the bridge, picking', () => {
  test('a click picks the innermost thing under the pointer; a wrapper as big as the page where there is nothing else', () => {
    const { at } = board(PAGE)
    expect(at({ designs: 'at', ask: 1, x: 850, y: 40 })).toMatchObject({ label: 'b · now', path: [0, 0, 1, 0], edit: undefined })
    expect(at({ designs: 'at', ask: 2, x: 810, y: 25 })).toMatchObject({ label: 'button · Pay now', path: [0, 0, 1] })
    expect(at({ designs: 'at', ask: 3, x: 500, y: 500 })).toMatchObject({ label: expect.stringMatching(/^div · /), path: [0] })
  })

  test('a double click on a line of words has them typed over at once, alone or with a word stressed among them; on what holds more, it picks it', () => {
    const { at } = board(PAGE)
    expect(at({ designs: 'at', ask: 1, x: 100, y: 40, edit: true })).toMatchObject({ path: [0, 0, 0], edit: true })
    expect(at({ designs: 'at', ask: 2, x: 850, y: 40, edit: true })).toMatchObject({ path: [0, 0, 1, 0], edit: true })
    expect(at({ designs: 'at', ask: 3, x: 810, y: 25, edit: true }), 'the button: words and a word in bold').toMatchObject({ path: [0, 0, 1], edit: true })
    expect(at({ designs: 'at', ask: 4, x: 500, y: 60, edit: true }), 'the bar holds a heading').toMatchObject({ path: [0, 0], edit: undefined })
    expect(at({ designs: 'at', ask: 5, x: 50, y: 440, edit: true }), 'a control with a handler of its own inside').toMatchObject({ path: [0, 2], edit: undefined })
  })

  test('an element is told for editing: its tag, its words, its own CSS, how it is drawn', () => {
    const { at } = board(PAGE)
    expect(at({ designs: 'element', ask: 1, path: [0, 0, 1] }).hand).toMatchObject({ path: [0, 0, 1], tag: 'button', words: true, said: 'Pay now', css: 'color: red' })
    expect(at({ designs: 'element', ask: 4, path: [0, 0] }).hand).toMatchObject({ tag: 'header', words: false })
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

  test('words are typed over in place: Enter keeps them, and says them; so does Escape; words left as they were are nothing to write', () => {
    const { ask, page, said } = board(PAGE)
    const h1 = page.document.querySelector('h1')!
    const key = (name: string) => h1.dispatchEvent(new page.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    ask({ designs: 'words', path: [0, 0, 0] })
    // Words alone, where the browser has that (jsdom has not).
    expect(h1.getAttribute('contenteditable')).toMatch(/^(plaintext-only|true)$/)
    h1.textContent = 'All orders'
    key('Enter')
    h1.dispatchEvent(new page.Event('blur'))
    expect(said).toEqual([{ designs: 'words', path: [0, 0, 0], text: 'All orders', html: 'All orders', was: 'Your orders' }])
    expect(h1.hasAttribute('contenteditable')).toBe(false)

    // Escape ends the typing as Enter does: what was typed stays.
    ask({ designs: 'words', path: [0, 0, 0] })
    h1.textContent = 'Every order'
    key('Escape')
    h1.dispatchEvent(new page.Event('blur'))
    expect(said).toEqual([{ designs: 'words', path: [0, 0, 0], text: 'Every order', html: 'Every order', was: 'All orders' }])
    expect(h1.textContent).toBe('Every order')
    expect(h1.hasAttribute('contenteditable')).toBe(false)
    // Nothing typed: nothing to write.
    ask({ designs: 'words', path: [0, 0, 0] })
    key('Escape')
    h1.dispatchEvent(new page.Event('blur'))
    expect(said, 'no words: nothing to write').toEqual([{ designs: 'words', path: [0, 0, 0] }])
    // An element that holds more than words is not typed over.
    ask({ designs: 'words', path: [0, 0] })
    expect(page.document.querySelector('header')!.hasAttribute('contenteditable')).toBe(false)
  })

  test('a line with things set among its words is typed over with them staying: a break, a word stressed, an icon; what typing leaves that is no part of a line is taken out', () => {
    const { ask, page, said } = board(`
      <h1 data-box="0 0 400 80">Baked before<br>the street <em class="warm">wakes up.</em></h1>
      <a data-box="0 100 200 40" href="#menu">See the menu <svg viewBox="0 0 8 8"><path d="M0 0h8"/></svg></a>
      <p data-box="0 200 400 40"><svg viewBox="0 0 8 8"><title>Star</title></svg></p>`)
    const h1 = page.document.querySelector('h1')!
    const done = (el: Element) => (el.dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })), el.dispatchEvent(new page.Event('blur')))
    ask({ designs: 'words', path: [0], x: 10, y: 10 })
    // Rich text, so what is among the words stays: plain text would flatten it.
    expect(h1.getAttribute('contenteditable')).toBe('true')
    // As a browser leaves it after typing and a paste: the first words changed, a block made of a new line, a script, a handler.
    h1.firstChild!.nodeValue = 'Baked early, '
    h1.querySelector('em')!.setAttribute('onclick', 'x()')
    h1.insertAdjacentHTML('beforeend', '<div>every <b>day</b></div><script>x()</script>')
    done(h1)
    const html = 'Baked early, <br>the street <em class="warm">wakes up.</em>every <b>day</b>'
    expect(said).toEqual([{ designs: 'words', path: [0], html, was: 'Baked before<br>the street <em class="warm">wakes up.</em>' }])
    expect(h1.innerHTML).toBe(html)
    expect(h1.hasAttribute('contenteditable')).toBe(false)

    // A link with an icon: the icon and its shapes stay.
    const link = page.document.querySelector('a')!
    ask({ designs: 'words', path: [1] })
    link.firstChild!.nodeValue = 'Our menu '
    done(link)
    expect(said).toEqual([{ designs: 'words', path: [1], html: 'Our menu <svg viewBox="0 0 8 8"><path d="M0 0h8"></path></svg>', was: 'See the menu <svg viewBox="0 0 8 8"><path d="M0 0h8"></path></svg>' }])
    // Every word taken out: the old ones are back, nothing to write.
    ask({ designs: 'words', path: [1] })
    link.firstChild!.nodeValue = ' '
    done(link)
    expect(said).toEqual([{ designs: 'words', path: [1] }])
    expect(link.textContent).toContain('Our menu')
    // An icon alone holds no words to type over, whatever its title says.
    ask({ designs: 'words', path: [2] })
    expect(page.document.querySelector('p')!.hasAttribute('contenteditable')).toBe(false)
  })

  test('a line of words is put back as it was, for a typing taken back: in an element of words alone, never with what runs, never over more than a line', () => {
    const { at, page } = board(PAGE)
    const h1 = page.document.querySelector('h1')!
    expect(at({ designs: 'line', ask: 1, path: [0, 0, 0], html: 'All <em onclick="x()">orders</em><script>x()</script><div>today</div>' }).hand).toMatchObject({ said: 'All orderstoday', words: true })
    expect(h1.innerHTML).toBe('All <em>orders</em>today')
    // No words at all would leave nothing to pick: it stays as it is.
    at({ designs: 'line', ask: 2, path: [0, 0, 0], html: ' ' })
    expect(h1.innerHTML).toBe('All <em>orders</em>today')
    // The bar holds a heading and a button: no line of words to set.
    at({ designs: 'line', ask: 3, path: [0, 0], html: 'Gone' })
    expect(page.document.querySelector('header')!.children).toHaveLength(2)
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

  test('a screen the bridge boxed counts as the file has it: its box is no child of its own, and the screen is picked, not edited', () => {
    const { at, page } = board('<main data-box="0 0 400 300"><div data-screen="390x844" data-box="0 0 390 300"><p data-box="10 10 100 20">Hi</p></div><p data-box="0 310 100 20">After</p></main>')
    expect(page.document.querySelector('[data-designs-screen]')).toBeTruthy()
    // What is in a screen is picked where its file has it.
    expect(at({ designs: 'at', ask: 1, x: 20, y: 15 }).path).toEqual([0, 0, 0])
    // The screen itself, not the box around it; its size is the bridge's, not its file's CSS, so it is not edited.
    expect(at({ designs: 'at', ask: 1, x: 200, y: 200 })).toMatchObject({ label: 'div · Hi', path: undefined })
    expect(at({ designs: 'element', ask: 2, path: [0, 1] })).toMatchObject({ label: 'p · After', path: [0, 1] })
    expect(at({ designs: 'element', ask: 3, path: [0, 0, 0] }), 'what is in the screen is where its file has it').toMatchObject({ label: 'p · Hi', path: [0, 0, 0] })
  })
})

describe('the bridge, a link pressed', () => {
  // A page of two boards' worth of links: to another board, to a place of its own, to what is no board.
  const LINKS = `
    <nav>
      <a id="plain" href="booking.html">Book a repair</a>
      <a id="dotted" href="./booking.html">Book</a>
      <a id="placed" href="booking.html#form">Book</a>
      <a id="asked" href="booking.html?plan=pro">Book</a>
      <a id="inner" href="prices.html"><span>See <b>prices</b></span></a>
      <a id="kept" href="booking.html" onclick="event.stopPropagation()">Book</a>
      <a id="web" href="https://example.com/booking.html">Elsewhere</a>
      <a id="up" href="../other/booking.html">Up</a>
      <a id="text" href="notes.txt">Notes</a>
      <a id="empty" href="">Again</a>
      <a id="top" href="#">Top</a>
      <a id="hash" href="#prices">Prices</a>
      <a id="script" href="javascript:void 0">Run</a>
      <span id="none">No link</span>
    </nav>
    <h2 id="prices">Prices</h2>`
  /** A click on an element of the page: what the bridge said of it, and whether the frame would still follow the link. */
  const press = (page: Window & typeof globalThis, said: BoardSays[], id: string) => {
    said.length = 0
    const click = new page.MouseEvent('click', { bubbles: true, cancelable: true })
    const on = page.document.getElementById(id)!
    ;(on.querySelector('b') ?? on).dispatchEvent(click)
    return { said: [...said], followed: !click.defaultPrevented }
  }

  test('to another file of the folder: said to the canvas, whatever place or query it has, whatever the page does with the press; the frame stays', () => {
    const { page, said } = board(LINKS)
    for (const id of ['plain', 'dotted', 'placed', 'asked', 'kept']) expect(press(page, said, id), id).toEqual({ said: [{ designs: 'go', file: 'booking.html' }], followed: false })
    expect(press(page, said, 'inner'), 'pressed on what the link holds').toEqual({ said: [{ designs: 'go', file: 'prices.html' }], followed: false })
  })

  test('to the web, out of the folder, to a file that is no page, or to nowhere: nothing happens, and the frame stays', () => {
    const { page, said } = board(LINKS)
    for (const id of ['web', 'up', 'text', 'empty', 'top']) expect(press(page, said, id), id).toEqual({ said: [], followed: false })
  })

  test('to a place of the board: the board goes there itself; a script runs; a press on no link is the page\'s own', () => {
    const { page, said } = board(LINKS)
    expect(press(page, said, 'hash')).toEqual({ said: [], followed: false })
    expect(page.location.hash).toBe('#prices')
    expect(press(page, said, 'script')).toEqual({ said: [], followed: true })
    expect(press(page, said, 'none')).toEqual({ said: [], followed: true })
  })

  test('a press in a link whose words are being typed over says nothing', () => {
    const { ask, page, said } = board('<p><a id="plain" href="booking.html">Book a repair</a></p>')
    ask({ designs: 'words', path: [0, 0] })
    expect(press(page, said, 'plain')).toEqual({ said: [], followed: false })
  })

  test('Escape pressed in the board is said to the canvas, whatever the page does with the key; not while words are typed over', () => {
    const { ask, page, said } = board('<h1>Your orders</h1><input id="field" onkeydown="event.stopPropagation()">')
    const key = (on: Element, name: string) => on.dispatchEvent(new page.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    said.length = 0
    key(page.document.body, 'a')
    expect(said).toEqual([])
    key(page.document.getElementById('field')!, 'Escape')
    expect(said).toEqual([{ designs: 'escape' }])
    // Typed over, the words take Escape: it ends the typing.
    ask({ designs: 'words', path: [0] })
    key(page.document.querySelector('h1')!, 'Escape')
    expect(said).not.toContainEqual({ designs: 'escape' })
  })
})

describe("the bridge, a control of the board's own", () => {
  // A bar of the board's, marked as its controls, and a button that is not one of them.
  const TWEAKS = `
    <nav data-control data-box="0 0 600 40">
      <span data-box="0 0 100 40">Colours</span>
      <button data-box="100 0 100 40" onclick="document.body.dataset.theme = 'forest'">Forest</button>
      <button data-box="200 0 100 40" onclick="document.body.dataset.theme = 'night'"><b data-box="210 10 40 20">Night</b></button>
    </nav>
    <main data-box="0 100 600 400"><button data-box="0 100 100 40" onclick="document.body.dataset.paid = 'yes'">Pay</button></main>`

  test('a click on it presses it, as in the page, and says it is one; the pointer on it presses nothing', () => {
    const { ask, page } = board(TWEAKS)
    const theme = () => page.document.body.dataset['theme']
    // Pointed at: a control, not pressed.
    expect(ask({ designs: 'at', ask: 1, x: 150, y: 20 })).toMatchObject({ control: true, element: { label: 'button · Forest' } })
    expect(theme()).toBeUndefined()
    expect(ask({ designs: 'at', ask: 2, x: 150, y: 20, press: true })).toMatchObject({ control: true, element: { label: 'button · Forest' } })
    expect(theme()).toBe('forest')
    // Pressed on what a control holds: the press is the control's.
    expect(ask({ designs: 'at', ask: 3, x: 220, y: 20, press: true })).toMatchObject({ control: true, element: { label: 'b · Night' } })
    expect(theme()).toBe('night')
  })

  test('a double click picks it, its words to be typed over, and presses nothing; a click on what is no control picks, whatever handler it has', () => {
    const { ask, page } = board(TWEAKS)
    expect(ask({ designs: 'at', ask: 1, x: 150, y: 20, edit: true })).toMatchObject({ control: true, edit: true, hand: { path: [0, 1], words: true } })
    expect(page.document.body.dataset['theme']).toBeUndefined()
    const pay = ask({ designs: 'at', ask: 2, x: 50, y: 120, press: true })
    expect(pay).toMatchObject({ element: { label: 'button · Pay' } })
    expect(pay).not.toHaveProperty('control')
    expect(page.document.body.dataset['paid']).toBeUndefined()
  })
})
