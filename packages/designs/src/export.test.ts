import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { resolveChromePath } from '@openagt/util-chrome'
import { designJson, type Design } from './design.js'
import { exportDesign, pagesOf, sheet, zip, type Drawing } from './export.js'
import { writeDesignFile } from './write.js'

const A = { file: 'a.html', title: 'A · "One" <column>', x: 100, y: 50, w: 400, h: 300 }
const B = { file: 'b.html', title: 'B · Phone', x: 580, y: 50, w: 200, h: 420 }
const DESIGN: Design = { title: 'Pay & go', status: 'open', boards: [A, B] }
const page = (bg: string) => `<!doctype html><html><head><title>t</title></head><body style="margin:0;background:${bg}"><p>"Pay" & go</p><script>document.body.dataset.view = String(designs.state)</script></body></html>`

/** The files of a zip, read back as any unzipper reads them: from the list at its end. */
function unzipped(bytes: Buffer): Record<string, string> {
  const end = bytes.length - 22
  assert.equal(bytes.readUInt32LE(end), 0x06054b50, 'the end of the zip')
  const files: Record<string, string> = {}
  let at = bytes.readUInt32LE(end + 16)
  for (let n = 0; n < bytes.readUInt16LE(end + 10); n++) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50, 'an entry of its list')
    const [packed, name, local] = [bytes.readUInt32LE(at + 20), bytes.readUInt16LE(at + 28), bytes.readUInt32LE(at + 42)]
    assert.equal(bytes.readUInt32LE(local), 0x04034b50, 'the file where the list says')
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28)
    files[bytes.toString('utf8', at + 46, at + 46 + name)] = inflateRawSync(bytes.subarray(start, start + packed)).toString('utf8')
    at += 46 + name + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32)
  }
  return files
}

test('the boards on one sheet: placed as on the canvas, each under its title, in a frame where scripts run and nothing else; drawn smaller when a side is too long', () => {
  const all = sheet(DESIGN.title, [
    { ...A, doc: page('red') },
    { ...B, doc: page('blue') },
  ])
  // 80 around the boards, and 48 over them for the titles.
  assert.deepEqual([all.w, all.h, all.zoom], [840, 628, 1])
  assert.deepEqual(all.at, [
    { x: 80, y: 128, w: 400, h: 300 },
    { x: 560, y: 128, w: 200, h: 420 },
  ])
  assert.match(all.html, /<title>Pay &amp; go<\/title>/)
  assert.match(all.html, /<h2 style="left:80px;top:80px;width:400px">A · &quot;One&quot; &lt;column><\/h2>\n<iframe title="A · &quot;One&quot; &lt;column>" sandbox="allow-scripts" style="left:80px;top:128px;width:400px;height:300px" data-doc="&lt;!doctype html>/)
  assert.match(all.html, /style="left:560px;top:128px;width:200px;height:420px" data-doc=/)
  // A board's page is an attribute: its quotes and its & are escaped, and it is set once the sheet is laid out.
  assert.ok(all.html.includes('&lt;p>&quot;Pay&quot; &amp; go&lt;/p>'))
  assert.match(all.html, /frame\.srcdoc = frame\.dataset\.doc/)
  assert.match(all.html, /zoom: 1;/)

  const small = sheet(DESIGN.title, [{ ...A, doc: '' }, { ...B, doc: '' }], 420)
  assert.deepEqual([small.w, small.h, small.zoom], [420, 314, 0.5])
  assert.deepEqual(small.at, all.at, 'where the boards are before it is drawn smaller')
  assert.match(small.html, /zoom: 0\.5;/)

  // As a file among the design's files, the frames show the boards' own files, and a title opens its board.
  const index = sheet(DESIGN.title, [{ ...A, src: 'a.html' }], Infinity)
  assert.match(index.html, /<a href="a\.html">A · &quot;One&quot; &lt;column><\/a>/)
  assert.match(index.html, /sandbox="allow-scripts" style="left:80px;top:128px;width:400px;height:300px" src="a\.html">/)
})

test("the sheet's picture to print: a page per board, each as big as its board, showing the board's part of the picture, whatever size the picture was drawn at", () => {
  const at = [
    { x: 80, y: 128, w: 400, h: 300 },
    { x: 560, y: 128, w: 200, h: 420 },
  ]
  const pages = pagesOf('Pay', [{ w: 840, h: 628, zoom: 1, at }])
  assert.match(pages, /@page p0 \{ size: 400px 300px; margin: 0; \}\n\.p0 \{ page: p0; width: 400px; height: 300px; \}/)
  assert.match(pages, /@page p1 \{ size: 200px 420px; margin: 0; \}/)
  assert.match(pages, /<div class="p0"><img src="sheet-1\.png" style="width: 840px; height: 628px; margin: -128px 0 0 -80px"><\/div>\n<div class="p1"><img src="sheet-1\.png" style="width: 840px; height: 628px; margin: -128px 0 0 -560px"><\/div>/)
  // A picture drawn at half the size is shown at twice its own: the boards are where they were.
  const small = pagesOf('Pay', [{ w: 420, h: 314, zoom: 0.5, at }])
  assert.match(small, /<img src="sheet-1\.png" style="width: 840px; height: 628px; /)
  assert.match(small, /@page p0 \{ size: 400px 300px; margin: 0; \}/)
})

test('files zipped are read back whole, by their names', async () => {
  const files = { 'index.html': '<p>é ünï</p>'.repeat(500), 'design.json': '{}', 'empty.html': '' }
  const bytes = zip(Object.entries(files).map(([name, text]) => ({ name, bytes: Buffer.from(text) })))
  assert.deepEqual(unzipped(bytes), files)
  // And by the computer's own unzip, where it has one.
  const dir = await mkdtemp(join(tmpdir(), 'designs-zip-'))
  try {
    await writeFile(join(dir, 'd.zip'), bytes)
    let said: string | undefined
    try {
      said = execFileSync('unzip', ['-p', join(dir, 'd.zip'), 'index.html'], { encoding: 'utf8', maxBuffer: 1 << 24 })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    if (said !== undefined) assert.equal(said, files['index.html'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a design as a file: HTML is a zip of its files, each board working on its own; a PNG is one picture of the sheet; a PDF, that picture printed a page per board; every board in the view asked", async () => {
  const data = await mkdtemp(join(tmpdir(), 'designs-export-'))
  try {
    const folder = '2026-12-10_pay'
    await writeDesignFile(data, folder, 'design.json', designJson(DESIGN))
    await writeDesignFile(data, folder, 'a.html', page('red'))
    const shot: Array<{ html: string; w: number; h: number }> = []
    const printed: Array<{ html: string; beside: Record<string, string> }> = []
    const draw: Drawing = {
      shoot: async (html, size) => (shot.push({ html, w: size.w, h: size.h }), Buffer.from(`png ${shot.length}`)),
      print: async (html, beside) => (printed.push({ html, beside: Object.fromEntries(Object.entries(beside).map(([name, bytes]) => [name, bytes.toString()])) }), Buffer.from('%PDF')),
    }
    // A board not written yet: said, and nothing drawn.
    await assert.rejects(exportDesign(data, folder, DESIGN, 'pdf', {}, draw), /B · Phone is not written yet\./)
    assert.equal(shot.length, 0)
    await writeDesignFile(data, folder, 'b.html', page('blue'))

    const html = await exportDesign(data, folder, DESIGN, 'html', { states: { 'b.html': 'dark' } }, draw)
    assert.deepEqual([html.name, html.type], ['2026-12-10_pay.zip', 'application/zip'])
    const files = unzipped(html.bytes)
    assert.deepEqual(Object.keys(files), ['index.html', 'design.json', 'a.html', 'b.html'])
    assert.equal(files['design.json'], designJson(DESIGN))
    // A board's file is as written, with `designs` for its scripts: the view it is shown in, and no bridge.
    assert.equal(files['a.html'], page('red').replace('<head>', '<head><script>window.designs = { state: null, setState: function (state) { this.state = String(state) } }</script>'))
    assert.ok(files['b.html']!.includes('window.designs = { state: "dark",'))
    assert.doesNotMatch(files['b.html']!, /data-designs-bridge/)
    assert.match(files['index.html']!, /src="b\.html"/)
    assert.equal(shot.length + printed.length, 0, 'no Chrome for the files')

    const png = await exportDesign(data, folder, DESIGN, 'png', { states: { 'b.html': 'dark' } }, draw)
    assert.deepEqual([png.name, png.type, png.bytes.toString()], ['2026-12-10_pay.png', 'image/png', 'png 1'])
    assert.deepEqual([shot[0]!.w, shot[0]!.h], [840, 628])
    assert.equal(shot[0]!.html.match(/<iframe /g)?.length, 2)
    // Each board with the bridge, in its view: escaped, as its frame's page.
    assert.ok(shot[0]!.html.includes('state: &quot;dark&quot;') && shot[0]!.html.includes('state: null'))

    // Chrome draws once for a PDF too, however many boards: the sheet, then its picture printed.
    const pdf = await exportDesign(data, folder, DESIGN, 'pdf', { states: { 'b.html': 'dark' } }, draw)
    assert.deepEqual([pdf.name, pdf.type, pdf.bytes.toString()], ['2026-12-10_pay.pdf', 'application/pdf', '%PDF'])
    assert.equal(shot.length, 2)
    assert.equal(shot[1]!.html, shot[0]!.html)
    assert.deepEqual(printed[0]!.beside, { 'sheet-1.png': 'png 2' })
    assert.equal(printed[0]!.html, pagesOf(DESIGN.title, [sheet(DESIGN.title, DESIGN.boards.map(board => ({ ...board, doc: '' })))]))
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})

test('a design of several pages: HTML and PDF have every page, a PNG the page asked, the first when unsaid; a page with no board is left out', async () => {
  const data = await mkdtemp(join(tmpdir(), 'designs-export-'))
  try {
    const folder = '2026-12-10_pay'
    const design: Design = { title: 'Pay', status: 'open', pages: [{ id: 'home', title: 'Home' }, { id: 'flow', title: 'Flow <2>' }, { id: 'later', title: 'Later' }], boards: [{ ...A, on: 'flow' }, B] }
    await writeDesignFile(data, folder, 'a.html', page('red'))
    await writeDesignFile(data, folder, 'b.html', page('blue'))
    const shot: string[] = []
    const printed: Array<{ html: string; beside: string[] }> = []
    const draw: Drawing = { shoot: async html => (shot.push(html), Buffer.from('png')), print: async (html, beside) => (printed.push({ html, beside: Object.keys(beside) }), Buffer.from('%PDF')) }

    const files = unzipped((await exportDesign(data, folder, design, 'html', { page: 'flow' }, draw)).bytes)
    assert.deepEqual(Object.keys(files), ['index.html', 'b.html', 'a.html'])
    // One page under another, each under its title, its boards from its own corner.
    assert.match(files['index.html']!, /<h1 style="left:80px;top:80px">Home<\/h1>\n<h1 style="left:80px;top:804px">Flow &lt;2><\/h1>/)
    assert.match(files['index.html']!, /left:80px;top:224px;width:200px;height:420px" src="b\.html"/)
    assert.match(files['index.html']!, /left:80px;top:948px;width:400px;height:300px" src="a\.html"/)
    assert.doesNotMatch(files['index.html']!, /Later/)

    await exportDesign(data, folder, design, 'pdf', { page: 'flow' }, draw)
    assert.equal(shot.length, 2, 'a picture of each page with a board')
    assert.deepEqual(printed[0]!.beside, ['sheet-1.png', 'sheet-2.png'])
    assert.match(printed[0]!.html, /@page p0 \{ size: 200px 420px;[^]*@page p1 \{ size: 400px 300px;[^]*class="p0"><img src="sheet-1\.png"[^]*class="p1"><img src="sheet-2\.png"/)

    await exportDesign(data, folder, design, 'png', { page: 'flow' }, draw)
    await exportDesign(data, folder, design, 'png', {}, draw)
    assert.deepEqual(shot.slice(2).map(html => [...html.matchAll(/<iframe title="([^"]*)"/g)].map(found => found[1])), [['A · &quot;One&quot; &lt;column>'], ['B · Phone']])
    await assert.rejects(exportDesign(data, folder, design, 'png', { page: 'later' }, draw), /this page has no board yet/)
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})

test('drawn by a real Chrome: the PNG is as big as the sheet, and the PDF has a page per board, each its size', { skip: resolveChromePath(process.env) === undefined ? 'no Chrome on this computer' : false }, async () => {
  const data = await mkdtemp(join(tmpdir(), 'designs-export-'))
  try {
    const folder = '2026-12-10_pay'
    await writeDesignFile(data, folder, 'design.json', designJson(DESIGN))
    await writeDesignFile(data, folder, 'a.html', page('red'))
    await writeDesignFile(data, folder, 'b.html', page('blue'))
    const [png, pdf] = await Promise.all([exportDesign(data, folder, DESIGN, 'png'), exportDesign(data, folder, DESIGN, 'pdf')])
    assert.equal(png.bytes.toString('latin1', 1, 4), 'PNG')
    // A PNG says its width and height first.
    assert.deepEqual([png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20)], [840, 628])
    const text = pdf.bytes.toString('latin1')
    assert.equal(text.slice(0, 5), '%PDF-')
    // In points, three quarters of a pixel.
    const pages = [...text.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(found => [Math.round(Number(found[1])), Math.round(Number(found[2]))])
    assert.deepEqual(pages, [[300, 225], [150, 315]])
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})
