import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { resolveChromePath } from '@openagt/browser'
import { HOST_RULES, shootSmall, smallSize } from './picture.js'

test("a board's picture fetches nothing but its web fonts: every name is not found but Google Fonts'", () => {
  assert.equal(HOST_RULES, 'MAP * ~NOTFOUND, EXCLUDE fonts.googleapis.com, EXCLUDE fonts.gstatic.com')
})

test("a card's picture of a board has the board's shape, 640 pixels on its longest side at most, half the board at most", () => {
  assert.deepEqual(smallSize({ w: 1280, h: 800 }), { w: 640, h: 400, scale: 0.5 })
  assert.deepEqual(smallSize({ w: 390, h: 844 }), { w: 195, h: 422, scale: 0.5 })
  // A tall page, whole, a few hundred pixels high: not 3,000.
  assert.deepEqual(smallSize({ w: 1280, h: 6400 }), { w: 128, h: 640, scale: 0.1 })
  assert.deepEqual(smallSize({ w: 2560, h: 1600 }), { w: 640, h: 400, scale: 0.25 })
})

/** The width and height a PNG says it has. */
const pngSize = (png: Buffer): [number, number] => [png.readUInt32BE(16), png.readUInt32BE(20)]

test("drawn by a real Chrome: a tall board's small picture is the whole board, its size", { skip: resolveChromePath(process.env) === undefined ? 'no Chrome on this computer' : false }, async () => {
  // Ten bands, top to bottom: the last one is in the picture.
  const bands = Array.from({ length: 10 }, (_, i) => `<div style="height:640px;background:${i === 9 ? '#ff0000' : '#ffffff'}"></div>`).join('')
  const png = await shootSmall(`<!doctype html><html><body style="margin:0">${bands}</body></html>`, { w: 1280, h: 6400 })
  assert.deepEqual(pngSize(png), [128, 640])
  assert.ok(png.length < 20_000, `a small picture: ${png.length} bytes`)
})
