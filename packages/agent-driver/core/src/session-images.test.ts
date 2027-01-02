import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { namedImages, SessionImages } from './session-images.js'
import { FileSessionLog } from './session-log.js'

// What a session's log keeps of its images: those a call gave back to the agent, the image files a
// call made, and the image files a message names, each by the name the store keeps it under.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle r="4"/></svg>')

/** A store that keeps in memory: each image by its first bytes' words, so a test can say which it was. */
function memoryStore(): { keep: (bytes: Buffer) => Promise<string | undefined>; kept: Buffer[] } {
  const kept: Buffer[] = []
  return {
    kept,
    keep: async bytes => {
      if (!bytes.equals(PNG) && !bytes.equals(SVG)) return undefined
      kept.push(bytes)
      return bytes.equals(PNG) ? 'png-name.png' : 'svg-name.svg'
    },
  }
}

async function copy(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'session-images-'))
}

test('the images a message names that may be files: markdown and HTML, any address but one on the web', () => {
  const text = [
    '![logo](logo.svg) and ![chart](/abs/chart.png)',
    '<img src="./shots/a.png" width="16"> <img src=\'b.png\'>',
    '![npm](https://img.shields.io/npm/v/vike.svg) [![npm](https://img.shields.io/x.svg)](https://www.npmjs.com/package/vike)',
    '![data](data:image/png;base64,AAAA) ![file](file:///tmp/c.png) ![logo again](logo.svg)',
    '![spaces](<shots/my chart.png>) ![titled](t.png "A title") ![web](<https://example.com/a b.png>)',
  ].join('\n')
  assert.deepEqual(namedImages(text), ['logo.svg', '/abs/chart.png', 'file:///tmp/c.png', 'shots/my chart.png', 't.png', './shots/a.png', 'b.png'])
})

test('the images a message hands over by a link, as ChatGPT writes one: those alone, no other file and no link to a path', () => {
  const text = [
    '[Download the drawing (PNG)](sandbox:/home/me/ant.png), [`a[0]`](sandbox:/home/me/(b)/c.svg "A title") and [spaces](<sandbox:/home/me/my ant.webp>)',
    '![shown](sandbox:/home/me/shown.png) ![shown](sandbox:/home/me/shown.png)',
    '[the report](sandbox:/home/me/report.pdf) [changed](/repo/logo.png) [web](https://example.com/a.png)',
  ].join('\n')
  assert.deepEqual(namedImages(text), ['sandbox:/home/me/shown.png', 'sandbox:/home/me/ant.png', 'sandbox:/home/me/(b)/c.svg', 'sandbox:/home/me/my ant.webp'])
})

test("a message's image files are kept by the address it wrote, relative to the copy or whole; one not there, or no image, is not", async () => {
  const dir = await copy()
  try {
    await writeFile(join(dir, 'logo.svg'), SVG)
    await writeFile(join(dir, 'chart.png'), PNG)
    await writeFile(join(dir, 'my chart.png'), PNG)
    await writeFile(join(dir, 'notes.png'), 'not a picture')
    const store = memoryStore()
    const images = new SessionImages(dir, store.keep)
    const text = `![logo](logo.svg)\n\n![chart](${join(dir, 'chart.png')})\n\n![again](${pathToFileURL(join(dir, 'chart.png')).href})\n\n![spaces](<my chart.png>)\n\n![gone](gone.png) ![notes](notes.png) ![web](https://example.com/x.png)\n\n[Download](sandbox:${join(dir, 'chart.png')}) [gone](sandbox:/gone/ant.png)`
    assert.deepEqual(await images.of({ type: 'text', text }), [
      { name: 'svg-name.svg', path: 'logo.svg' },
      { name: 'png-name.png', path: join(dir, 'chart.png') },
      { name: 'png-name.png', path: pathToFileURL(join(dir, 'chart.png')).href },
      { name: 'png-name.png', path: 'my chart.png' },
      { name: 'png-name.png', path: `sandbox:${join(dir, 'chart.png')}` },
    ])
    // With no copy, a relative name names nothing.
    assert.deepEqual(await new SessionImages(undefined, store.keep).of({ type: 'text', text: '![logo](logo.svg)' }), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('what a call gave back to the agent is kept: the bytes it saw, named by the file the call read; a file it viewed by its path', async () => {
  const dir = await copy()
  try {
    await writeFile(join(dir, 'chart.png'), PNG)
    const store = memoryStore()
    const images = new SessionImages(dir, store.keep)
    await images.of({ type: 'action', label: 'Read', detail: join(dir, 'chart.png'), id: 't1' })
    assert.deepEqual(await images.of({ type: 'output', id: 't1', text: '', seen: [{ mediaType: 'image/png', data: PNG.toString('base64') }] }), [{ name: 'png-name.png', path: join(dir, 'chart.png') }])
    // A screenshot a tool took has no file.
    await images.of({ type: 'action', label: 'mcp__chrome__take_screenshot', id: 't2' })
    assert.deepEqual(await images.of({ type: 'output', id: 't2', text: 'Took a screenshot', seen: [{ mediaType: 'image/png', data: PNG.toString('base64') }] }), [{ name: 'png-name.png' }])
    // Codex's view of an image names its file.
    await images.of({ type: 'action', label: 'imageView', detail: 'chart.png', id: 't3' })
    assert.deepEqual(await images.of({ type: 'output', id: 't3', text: '', seen: [{ path: 'chart.png' }] }), [{ name: 'png-name.png', path: 'chart.png' }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the image files a call made are kept: one its CLI says it changed, and one a command named that changed since the call began; one it only named is not', async () => {
  const dir = await copy()
  try {
    await mkdir(join(dir, 'shots'))
    await writeFile(join(dir, 'old.png'), PNG)
    const long = new Date(Date.now() - 60_000)
    await utimes(join(dir, 'old.png'), long, long)
    const store = memoryStore()
    const images = new SessionImages(dir, store.keep)

    await images.of({ type: 'action', label: 'Write', detail: join(dir, 'logo.svg'), id: 'w1' })
    await writeFile(join(dir, 'logo.svg'), SVG)
    assert.deepEqual(await images.of({ type: 'output', id: 'w1', text: '', changed: [{ path: join(dir, 'logo.svg'), added: 1, removed: 0, created: true }] }), [{ name: 'svg-name.svg', path: join(dir, 'logo.svg') }])

    await images.of({ type: 'action', label: 'Bash', detail: 'cd shots && python3 plot.py --out=chart.png; ls ../old.png', id: 'b1' })
    await writeFile(join(dir, 'shots', 'chart.png'), PNG)
    assert.deepEqual(await images.of({ type: 'output', id: 'b1', text: 'done' }), [{ name: 'png-name.png', path: 'chart.png' }])

    // A command that only names an image it did not touch made none.
    await images.of({ type: 'action', label: 'Bash', detail: 'file old.png', id: 'b2' })
    assert.deepEqual(await images.of({ type: 'output', id: 'b2', text: 'old.png: PNG image data' }), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("the log names a session's images on the lines they came with, and writes none of the bytes a call gave back", async () => {
  const dir = await copy()
  try {
    await writeFile(join(dir, 'chart.png'), PNG)
    const store = memoryStore()
    const log = new FileSessionLog(dir, { id: 'r1' }, false, () => '2026-12-07T10:00:00.000Z', new SessionImages(dir, store.keep))
    await log.open()
    void log.record({ type: 'action', label: 'Read', detail: join(dir, 'chart.png'), id: 't1' })
    void log.record({ type: 'output', id: 't1', text: '', seen: [{ mediaType: 'image/png', data: PNG.toString('base64') }] })
    void log.record({ type: 'text', text: 'Here: ![chart](chart.png)' })
    await log.record({ type: 'thought', text: 'done' })
    const lines = (await readFile(log.diaryPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    const at = '2026-12-07T10:00:00.000Z'
    assert.deepEqual(lines, [
      { kind: 'action', label: 'Read', detail: join(dir, 'chart.png'), id: 't1', at },
      { kind: 'output', id: 't1', text: '', at, images: [{ name: 'png-name.png', path: join(dir, 'chart.png') }] },
      { kind: 'said', text: 'Here: ![chart](chart.png)', at, images: [{ name: 'png-name.png', path: 'chart.png' }] },
      { kind: 'thought', text: 'done', at },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
