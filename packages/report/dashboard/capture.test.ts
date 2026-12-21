import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { capturePage, cropped, hasUnreadFrame, inPicture, OWN, type Area, type Draw } from './capture.js'
import { canvasOf, drawn, fakeCanvases } from './testing.js'

beforeEach(fakeCanvases)
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

/** A window of this size, at this pixel ratio. */
function windowOf(width: number, height: number, ratio: number): void {
  vi.stubGlobal('innerWidth', width)
  vi.stubGlobal('innerHeight', height)
  vi.stubGlobal('devicePixelRatio', ratio)
}

test("the page is drawn at the window's size and the screen's pixel ratio, as it is scrolled", async () => {
  windowOf(1280, 800, 2)
  const draw = vi.fn<Draw>(async () => canvasOf(2560, 1600))
  const picture = await capturePage(undefined, draw)
  expect(draw).toHaveBeenCalledTimes(1)
  const [node, options] = draw.mock.calls[0]!
  expect(node).toBe(document.documentElement)
  expect(options).toMatchObject({ width: 1280, height: 800, scale: 2, features: { restoreScrollPosition: true } })
  expect([picture.canvas.width, picture.canvas.height, picture.ratio]).toEqual([2560, 1600, 2])
})

/** Each element of the page stands where `at` gives, by its id; one with none, over the whole window. */
function laidOut(at: Record<string, [x: number, y: number, width: number, height: number]>): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [x, y, width, height] = at[this.id] ?? [0, 0, window.innerWidth, window.innerHeight]
    return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height } as DOMRect
  })
}

/** What of the page is drawn, by the filter the page was drawn with: each element's id, or a text's words. */
async function drawnOf(area?: Area): Promise<string[]> {
  const draw = vi.fn<Draw>(async () => canvasOf(window.innerWidth, window.innerHeight))
  await capturePage(area, draw)
  const { filter } = draw.mock.calls[0]![1]
  const walk = (node: Node): string[] =>
    [...node.childNodes].filter(child => filter!(child)).flatMap(child => [child instanceof Element ? child.id : child.textContent!.trim(), ...walk(child)].filter(Boolean))
  return walk(document.body)
}

test("the plugin's own elements are not in the picture, and everything else in sight is", async () => {
  windowOf(1280, 800, 1)
  document.body.innerHTML = `<main id="main"><p id="p">the page</p></main><div id="own" ${OWN}=""><button id="capture">Capture</button></div>`
  laidOut({})
  expect(await drawnOf()).toEqual(['main', 'p', 'the page'])
  expect(inPicture(document.getElementById('own')!)).toBe(false)
})

test('an element wholly out of the window is drawn empty, at its size, and one in it whole: a long chat is drawn as far as it is in sight', async () => {
  windowOf(1280, 800, 1)
  document.body.innerHTML = `<div id="chat">${[0, 1, 2, 3].map(n => `<div id="row${n}"><p id="words${n}">row ${n}</p></div>`).join('')}</div>`
  // Each row 600px tall, the chat scrolled by 900px: the second and third rows are in sight.
  laidOut({ chat: [0, 0, 1280, 800], row0: [0, -900, 1280, 600], row1: [0, -300, 1280, 600], row2: [0, 300, 1280, 600], row3: [0, 900, 1280, 600] })
  expect(await drawnOf()).toEqual(['chat', 'row0', 'row1', 'words1', 'row 1', 'row2', 'words2', 'row 2', 'row3'])
})

test("an area's picture draws only what is in the area", async () => {
  windowOf(1280, 800, 1)
  document.body.innerHTML = '<nav id="sidebar"><a id="link">a session</a></nav><main id="main"><p id="p">the chat</p></main>'
  laidOut({ sidebar: [0, 0, 300, 800], main: [300, 0, 980, 800], p: [320, 20, 900, 40] })
  expect(await drawnOf({ x: 400, y: 0, width: 400, height: 200 })).toEqual(['sidebar', 'main', 'p', 'the chat'])
  expect(await drawnOf()).toEqual(['sidebar', 'link', 'a session', 'main', 'p', 'the chat'])
})

test('what is drawn away from an element out of sight is drawn: placed on the window, or what overflows it into sight', async () => {
  windowOf(1280, 800, 1)
  document.body.innerHTML = `
    <div id="above"><div id="toast" style="position: fixed">saved</div></div>
    <div id="tall"><p id="spill">spills into sight</p></div>
    <div id="gone"><div id="away" style="position: fixed">far</div></div>`
  laidOut({ above: [0, -100, 1280, 0], toast: [1000, 700, 200, 40], tall: [0, -500, 1280, 100], gone: [0, -500, 1280, 100], away: [0, -300, 100, 40] })
  Object.defineProperty(document.getElementById('tall'), 'scrollHeight', { value: 700 })
  expect(await drawnOf()).toEqual(['above', 'toast', 'saved', 'tall', 'spill', 'spills into sight', 'gone'])
})

test('an element out of sight that its content sizes, or with no box of its own, is drawn whole: emptied, what is in sight would move', async () => {
  windowOf(1280, 800, 1)
  document.body.innerHTML = `
    <p id="text"><b id="bold">long words</b> and more</p>
    <div id="contents" style="display: contents"><i id="inside">in sight</i></div>
    <table id="table"><tbody id="body"><tr id="row"><td id="cell"><span id="in-cell">a cell</span></td></tr></tbody></table>
    <div id="hidden" style="display: none"><p id="unseen">not drawn</p></div>`
  laidOut({ bold: [0, -40, 1280, 20], contents: [0, 0, 0, 0], inside: [0, 0, 100, 20], row: [0, -100, 1280, 20], cell: [0, -100, 1280, 20], hidden: [0, 0, 0, 0] })
  expect(await drawnOf()).toEqual(['text', 'bold', 'long words', 'and more', 'contents', 'inside', 'in sight', 'table', 'body', 'row', 'cell', 'in-cell', 'a cell', 'hidden'])
})

test("an area's picture is cropped to it at a pixel ratio of 2", async () => {
  windowOf(1280, 800, 2)
  const page = canvasOf(2560, 1600)
  const picture = await capturePage({ x: 880, y: 48, width: 400, height: 520 }, async () => page)
  expect([picture.canvas.width, picture.canvas.height, picture.ratio]).toEqual([800, 1040, 2])
  expect(drawn).toEqual([['drawImage', page, 1760, 96, 800, 1040, 0, 0, 800, 1040]])
})

test("an area that reaches past the picture's edge is cut there", () => {
  const part = cropped(canvasOf(1000, 500), { x: 900, y: 400, width: 300, height: 300 }, 1)
  expect([part.width, part.height]).toEqual([100, 100])
})

test("a frame the page may not read is said of the picture it stands in: a design's board comes out blank", async () => {
  windowOf(1280, 800, 1)
  document.body.innerHTML = '<iframe id="board"></iframe><iframe id="own"></iframe>'
  const [board, own] = [document.getElementById('board') as HTMLIFrameElement, document.getElementById('own') as HTMLIFrameElement]
  // Another origin's, or sandboxed: the page has no document of it.
  Object.defineProperty(board, 'contentDocument', { value: null })
  board.getBoundingClientRect = () => ({ left: 900, right: 1280, top: 100, bottom: 500, width: 380, height: 400 }) as DOMRect
  own.getBoundingClientRect = () => ({ left: 0, right: 400, top: 0, bottom: 400, width: 400, height: 400 }) as DOMRect
  expect(hasUnreadFrame()).toBe(true)
  expect(hasUnreadFrame({ x: 1000, y: 200, width: 100, height: 100 })).toBe(true)
  expect(hasUnreadFrame({ x: 0, y: 0, width: 800, height: 800 })).toBe(false)
  const draw: Draw = async () => canvasOf(1280, 800)
  expect((await capturePage(undefined, draw)).blank).toBe(true)
  expect((await capturePage({ x: 0, y: 0, width: 800, height: 800 }, draw)).blank).toBeUndefined()
})
