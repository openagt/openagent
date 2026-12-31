import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveChromePath } from '@openagt/util-chrome'
import { HOST_RULES, shootBoard, shootSmall, smallSize } from './picture.js'
import { THUMB_SIDES, thumbSide } from './thumb-sides.js'

test("a board's picture fetches nothing but its web fonts: every name is not found but Google Fonts'", () => {
  assert.equal(HOST_RULES, 'MAP * ~NOTFOUND, EXCLUDE fonts.googleapis.com, EXCLUDE fonts.gstatic.com')
})

test("a card's picture of a board has the board's shape, as long on its longest side as the card asks, half the board at most", () => {
  assert.deepEqual(smallSize({ w: 1280, h: 800 }, 640), { w: 640, h: 400, scale: 0.5 })
  assert.deepEqual(smallSize({ w: 390, h: 844 }, 640), { w: 195, h: 422, scale: 0.5 })
  // A tall page, whole, a few hundred pixels high: not 3,000.
  assert.deepEqual(smallSize({ w: 1280, h: 6400 }, 640), { w: 128, h: 640, scale: 0.1 })
  assert.deepEqual(smallSize({ w: 2560, h: 1600 }, 640), { w: 640, h: 400, scale: 0.25 })
  // A board a card shows thirty pixels long, on a screen of two to one.
  assert.deepEqual(smallSize({ w: 1280, h: 800 }, 80), { w: 80, h: 50, scale: 0.0625 })
})

test("a card asks for a board's picture as long as it shows it, rounded up to a step: a few, each twice the one before, 640 at most", () => {
  assert.deepEqual(THUMB_SIDES, [40, 80, 160, 320, 640])
  assert.deepEqual([1, 40, 41, 60, 161, 328, 640, 900].map(thumbSide), [40, 40, 80, 80, 320, 640, 640, 640])
  assert.equal(thumbSide(Number.NaN), 640, 'none said: the longest')
})

/** The width and height a PNG says it has. */
const pngSize = (png: Buffer): [number, number] => [png.readUInt32BE(16), png.readUInt32BE(20)]

test("drawn by a real Chrome: a tall board's small picture is the whole board, its size", { skip: resolveChromePath(process.env) === undefined ? 'no Chrome on this computer' : false }, async () => {
  // Ten bands, top to bottom: the last one is in the picture.
  const bands = Array.from({ length: 10 }, (_, i) => `<div style="height:640px;background:${i === 9 ? '#ff0000' : '#ffffff'}"></div>`).join('')
  const page = `<!doctype html><html><body style="margin:0">${bands}</body></html>`
  const png = await shootSmall(page, { w: 1280, h: 6400 }, 640)
  assert.deepEqual(pngSize(png), [128, 640])
  assert.ok(png.length < 20_000, `a small picture: ${png.length} bytes`)
  // The smallest step: a picture 40 pixels high, the last band its bottom four.
  const tiny = await shootSmall(page, { w: 1280, h: 6400 }, 40)
  assert.deepEqual(pngSize(tiny), [8, 40])
})

test('a Chrome that draws nothing is told with what it said last, not with the whole command', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'designs-no-chrome-'))
  try {
    const chrome = join(dir, 'chrome')
    await writeFile(chrome, '#!/bin/sh\necho starting >&2\necho "error while loading shared libraries: libnss3.so" >&2\nexit 127\n', { mode: 0o755 })
    await assert.rejects(shootBoard('<p>A</p>', { w: 100, h: 100 }, { CHROME_PATH: chrome }), { message: 'Chrome did not draw it: error while loading shared libraries: libnss3.so' })
    await writeFile(chrome, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    await assert.rejects(shootBoard('<p>A</p>', { w: 100, h: 100 }, { CHROME_PATH: chrome }), { message: 'Chrome did not draw it: it closed, and said nothing of why' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a board is drawn under a long temporary folder too, as a session has under a long user name', { skip: resolveChromePath(process.env) === undefined ? 'no Chrome on this computer' : false }, async () => {
  const was = process.env['TMPDIR']
  const long = join(await mkdtemp(join(tmpdir(), 'designs-test-')), 'x'.repeat(80))
  await mkdir(long)
  process.env['TMPDIR'] = long
  try {
    assert.deepEqual(pngSize(await shootBoard('<!doctype html><p>Hello', { w: 400, h: 300 })), [400, 300])
  } finally {
    if (was === undefined) delete process.env['TMPDIR']
    else process.env['TMPDIR'] = was
  }
})
