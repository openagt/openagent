import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { capturePage, cropped, inPicture, OWN, type Draw } from './capture.js'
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

test("the plugin's own elements are not in the picture, and everything else is", async () => {
  windowOf(1280, 800, 1)
  document.body.innerHTML = `<main><p>the page</p></main><div ${OWN}=""><button>Capture</button></div>`
  const draw = vi.fn<Draw>(async () => canvasOf(1280, 800))
  await capturePage(undefined, draw)
  const { filter } = draw.mock.calls[0]![1]
  expect(filter).toBe(inPicture)
  expect(inPicture(document.querySelector(`[${OWN}]`)!)).toBe(false)
  expect(inPicture(document.querySelector('main')!)).toBe(true)
  expect(inPicture(document.querySelector('p')!.firstChild!)).toBe(true)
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
