import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { thumbs, thumbsDir, type Thumb } from './thumbs.js'

// No Chrome draws here: each test gives its own `shoot`, which answers the page it was given as the picture.

/** A project's data and a folder to keep pictures in, both thrown away after `run`. */
async function scratch(run: (at: { data: string; cache: string; put: (folder: string, files: Record<string, string>) => Promise<void>; kept: () => Promise<string[]> }) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'designs-thumbs-'))
  const data = join(dir, 'data')
  const cache = join(dir, 'cache')
  try {
    await run({
      data,
      cache,
      put: async (folder, files) => {
        await mkdir(join(data, 'designs', folder), { recursive: true })
        for (const [name, content] of Object.entries(files)) await writeFile(join(data, 'designs', folder, name), content)
      },
      // Every picture kept, as `<folder>/<board's file>/<picture>`, whichever project's.
      kept: async () => (await readdir(cache, { recursive: true }).catch((): string[] => [])).filter(name => name.endsWith('.png')).map(name => name.split('/').slice(1).join('/')).sort(),
    })
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10 })
  }
}

const json = (boards: object[]) => JSON.stringify({ title: 'Cart', boards })
const png = (page: string) => Buffer.from(page).toString('base64')
const FOLDER = '2026-12-10_cart'

test("a board's picture is drawn once per change of its file, its size or the step asked, and kept outside the project's data; the one nearest meanwhile is answered, and only the newest file's stay", async () => {
  await scratch(async ({ data, cache, put, kept }) => {
    const drawn: { w: number; h: number; side: number }[] = []
    const shoot = async (html: string, board: { w: number; h: number }, side: number) => (drawn.push({ w: board.w, h: board.h, side }), Buffer.from(`${side}: ${html}`))
    await put(FOLDER, { 'design.json': json([{ file: 'a.html', w: 400, h: 300 }, { file: 'b.html' }]), 'a.html': '<p>first</p>' })
    const pictures = thumbs({ cache, shoot, chrome: () => true })
    const text = (thumb: Thumb | null) => Buffer.from(thumb!.png, 'base64').toString()
    const sizes = async () => (await kept()).map(name => name.replace(/^.*_/, '')).sort()

    const first = await pictures.of(data, FOLDER, 'a.html', 160)
    assert.match(text(first), /^160: .*<p>first<\/p>/s, 'the board as put, the bridge in it, as long as asked')
    assert.equal(first!.stale, undefined)
    assert.deepEqual(drawn, [{ w: 400, h: 300, side: 160 }], "at the board's size")
    assert.deepEqual((await kept()).map(name => name.replace(/\/[\d.]+-\d+_/, '/<mark>_')), [`${FOLDER}/a.html/<mark>_160x120.png`])
    assert.deepEqual((await readdir(join(data, 'designs', FOLDER))).sort(), ['a.html', 'design.json'], "nothing written in the project's data")

    // Asked again, by this server or the next one started: read from its file.
    assert.deepEqual(await pictures.of(data, FOLDER, 'a.html', 160), first)
    assert.deepEqual(await thumbs({ cache, shoot, chrome: () => true }).of(data, FOLDER, 'a.html', 160), first)
    assert.equal(drawn.length, 1)

    // Asked at another step: the one kept, nearest in size, at once, the one asked drawn meanwhile; both kept. Half the board at most.
    assert.deepEqual(await pictures.of(data, FOLDER, 'a.html', 640), { png: first!.png, stale: true })
    assert.match(text(await pictures.of(data, FOLDER, 'a.html', 640, true)), /^640: /)
    assert.match(text(await pictures.of(data, FOLDER, 'a.html', 40, true)), /^40: /)
    assert.deepEqual(await sizes(), ['160x120.png', '200x150.png', '40x30.png'])

    // The board rewritten: the picture of it as it was, of the size asked, at once, the new one drawn meanwhile.
    const was = await pictures.of(data, FOLDER, 'a.html', 40)
    await put(FOLDER, { 'a.html': '<p>second, longer</p>' })
    assert.deepEqual(await pictures.of(data, FOLDER, 'a.html', 40), { png: was!.png, stale: true })
    const second = await pictures.of(data, FOLDER, 'a.html', 40, true)
    assert.match(text(second), /^40: .*second, longer/s)
    assert.equal(second!.stale, undefined)
    assert.equal(drawn.length, 4, 'drawn once, whoever asked')
    assert.deepEqual(await sizes(), ['40x30.png'], 'the ones of the board as it was are gone')
    assert.deepEqual(await pictures.of(data, FOLDER, 'a.html', 40), second)

    // The board given another size on the canvas: another picture.
    await put(FOLDER, { 'design.json': json([{ file: 'a.html', w: 390, h: 844 }]) })
    assert.equal((await pictures.of(data, FOLDER, 'a.html', 640, true))!.stale, undefined)
    assert.deepEqual(drawn.at(-1), { w: 390, h: 844, side: 640 })
    assert.deepEqual(await sizes(), ['195x422.png', '40x30.png'], 'the other size of the same file stays, until the file changes')

    // None to have: a board not written yet, one the design does not have, a design that is not there.
    await put(FOLDER, { 'design.json': json([{ file: 'a.html' }, { file: 'b.html' }]) })
    assert.equal(await pictures.of(data, FOLDER, 'b.html', 80), null)
    assert.equal(await pictures.of(data, FOLDER, 'z.html', 80), null)
    assert.equal(await pictures.of(data, '2026-12-11_none', 'a.html', 80), null)
  })
})

test('the pictures of cards not shown yet are drawn ahead, one at a time, behind the ones cards ask for: two boards at a time at most, each once; the pictures of boards and designs that are gone are dropped', async () => {
  await scratch(async ({ data, cache, put, kept }) => {
    // How many are drawn at once: of them all, and of the ones asked ahead.
    const at = { drawing: 0, most: 0, ahead: 0, mostAhead: 0 }
    const order: string[] = []
    const shoot = async (html: string) => {
      const name = /<p>(\w+)<\/p>/.exec(html)![1]!
      const isAhead = ['a', 'b', 'old'].includes(name)
      at.most = Math.max(at.most, ++at.drawing)
      if (isAhead) at.mostAhead = Math.max(at.mostAhead, ++at.ahead)
      order.push(name)
      await new Promise(done => setTimeout(done, 20))
      at.drawing--
      if (isAhead) at.ahead--
      return Buffer.from(html)
    }
    const files = ['a', 'b', 'c', 'd', 'e']
    await put(FOLDER, { 'design.json': json(files.map(name => ({ file: `${name}.html` }))), ...Object.fromEntries(files.map(name => [`${name}.html`, `<p>${name}</p>`])) })
    await put('2026-12-01_old', { 'design.json': json([{ file: 'old.html' }, { file: 'unwritten.html' }]), 'old.html': '<p>old</p>' })
    const pictures = thumbs({ cache, shoot, chrome: () => true })

    // A page has the cards far from the window drawn ahead, then asks for the last three boards of the card in it.
    const aheads = [...['a', 'b'].map(name => pictures.ahead(data, FOLDER, `${name}.html`, 80)), pictures.ahead(data, '2026-12-01_old', 'old.html', 80), pictures.ahead(data, '2026-12-01_old', 'unwritten.html', 80)]
    const asked = await Promise.all(['c', 'd', 'e'].map(name => pictures.of(data, FOLDER, `${name}.html`, 80)))
    assert.deepEqual(asked.map(each => /<p>(\w+)<\/p>/.exec(Buffer.from(each!.png, 'base64').toString())![1]), ['c', 'd', 'e'])
    await Promise.all(aheads)
    assert.equal(at.most, 2)
    assert.equal(at.mostAhead, 1, 'one drawn ahead at a time')
    assert.deepEqual([...order].sort(), ['a', 'b', 'c', 'd', 'e', 'old'], 'each once')
    assert.deepEqual((await kept()).map(name => name.split('/').slice(0, 2).join('/')), ['2026-12-01_old/old.html', ...files.map(name => `${FOLDER}/${name}.html`)])
    // One kept is not drawn again.
    await pictures.ahead(data, FOLDER, 'a.html', 80)
    assert.equal(order.length, 6)

    // A board deleted, and a design: their pictures go with the next round.
    await rm(join(data, 'designs', FOLDER, 'e.html'))
    await rm(join(data, 'designs', '2026-12-01_old'), { recursive: true })
    await pictures.tidy(data)
    assert.deepEqual((await kept()).map(name => name.split('/').slice(0, 2).join('/')), ['a', 'b', 'c', 'd'].map(name => `${FOLDER}/${name}.html`))
    assert.equal(order.length, 6, 'nothing drawn again')
  })
})

test('with no Chrome on the computer, or a board it could not draw, there is no picture: said at once, and the board not tried again', async () => {
  await scratch(async ({ data, cache, put, kept }) => {
    await put(FOLDER, { 'design.json': json([{ file: 'a.html' }]), 'a.html': '<p>a</p>' })
    let tried = 0
    const shoot = async (): Promise<Buffer> => {
      tried++
      throw new Error('Chrome took too long')
    }
    const none = thumbs({ cache, shoot, chrome: () => false })
    assert.equal(await none.of(data, FOLDER, 'a.html', 80), null)
    await none.ahead(data, FOLDER, 'a.html', 80)
    assert.equal(tried, 0)

    const pictures = thumbs({ cache, shoot, chrome: () => true })
    assert.equal(await pictures.of(data, FOLDER, 'a.html', 80), null)
    assert.equal(await pictures.of(data, FOLDER, 'a.html', 80, true), null)
    await pictures.ahead(data, FOLDER, 'a.html', 80)
    assert.equal(tried, 1)
    assert.deepEqual(await kept(), [])
  })
})

test("the pictures are kept in the person's cache folder, not in the project's data", () => {
  assert.equal(thumbsDir({ XDG_CACHE_HOME: '/x/cache', HOME: '/home/ana' }), '/x/cache/openagent/designs')
  assert.equal(thumbsDir({ HOME: '/home/ana' }), '/home/ana/.cache/openagent/designs')
})
