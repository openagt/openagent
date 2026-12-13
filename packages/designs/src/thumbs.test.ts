import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { thumbs, thumbsDir } from './thumbs.js'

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

test("a board's picture is drawn once per change of its file or its size, and kept outside the project's data; the one before is answered meanwhile, and only the newest stays", async () => {
  await scratch(async ({ data, cache, put, kept }) => {
    const drawn: { w: number; h: number }[] = []
    const shoot = async (html: string, board: { w: number; h: number }) => (drawn.push({ w: board.w, h: board.h }), Buffer.from(html))
    await put(FOLDER, { 'design.json': json([{ file: 'a.html', w: 400, h: 300 }, { file: 'b.html' }]), 'a.html': '<p>first</p>' })
    const pictures = thumbs({ cache, shoot, chrome: () => true })

    const first = await pictures.of(data, FOLDER, 'a.html')
    assert.match(Buffer.from(first!.png, 'base64').toString(), /<p>first<\/p>/, 'the board as put, the bridge in it')
    assert.equal(first!.stale, undefined)
    assert.deepEqual(drawn, [{ w: 400, h: 300 }], "at the board's size")
    assert.deepEqual((await kept()).map(name => name.replace(/\/[\d.]+-\d+_/, '/<mark>_')), [`${FOLDER}/a.html/<mark>_400x300.png`])
    assert.deepEqual((await readdir(join(data, 'designs', FOLDER))).sort(), ['a.html', 'design.json'], "nothing written in the project's data")

    // Asked again, by this server or the next one started: read from its file.
    assert.deepEqual(await pictures.of(data, FOLDER, 'a.html'), first)
    assert.deepEqual(await thumbs({ cache, shoot, chrome: () => true }).of(data, FOLDER, 'a.html'), first)
    assert.equal(drawn.length, 1)

    // The board rewritten: the picture of it as it was, at once, the new one drawn meanwhile.
    await put(FOLDER, { 'a.html': '<p>second, longer</p>' })
    assert.deepEqual(await pictures.of(data, FOLDER, 'a.html'), { png: first!.png, stale: true })
    const second = await pictures.of(data, FOLDER, 'a.html', true)
    assert.match(Buffer.from(second!.png, 'base64').toString(), /second, longer/)
    assert.equal(second!.stale, undefined)
    assert.equal(drawn.length, 2, 'drawn once, whoever asked')
    assert.equal((await kept()).length, 1, 'the one before is gone')
    assert.deepEqual(await pictures.of(data, FOLDER, 'a.html'), second)

    // The board given another size on the canvas: another picture.
    await put(FOLDER, { 'design.json': json([{ file: 'a.html', w: 390, h: 844 }]) })
    assert.equal((await pictures.of(data, FOLDER, 'a.html', true))!.stale, undefined)
    assert.deepEqual(drawn.at(-1), { w: 390, h: 844 })
    assert.deepEqual((await kept()).map(name => name.replace(/^.*_/, '')), ['390x844.png'])

    // None to have: a board not written yet, one the design does not have, a design that is not there.
    await put(FOLDER, { 'design.json': json([{ file: 'a.html' }, { file: 'b.html' }]) })
    assert.equal(await pictures.of(data, FOLDER, 'b.html'), null)
    assert.equal(await pictures.of(data, FOLDER, 'z.html'), null)
    assert.equal(await pictures.of(data, '2026-12-11_none', 'a.html'), null)
  })
})

test('one picture missing, the others the project misses are drawn too, not waited for: two boards at a time at most; the pictures of boards and designs that are gone are dropped', async () => {
  await scratch(async ({ data, cache, put, kept }) => {
    let drawing = 0
    let most = 0
    const order: string[] = []
    const shoot = async (html: string) => {
      most = Math.max(most, ++drawing)
      order.push(/<p>(\w+)<\/p>/.exec(html)![1]!)
      await new Promise(done => setTimeout(done, 20))
      drawing--
      return Buffer.from(html)
    }
    const files = ['a', 'b', 'c', 'd', 'e']
    await put(FOLDER, { 'design.json': json(files.map(name => ({ file: `${name}.html` }))), ...Object.fromEntries(files.map(name => [`${name}.html`, `<p>${name}</p>`])) })
    await put('2026-12-01_old', { 'design.json': json([{ file: 'old.html' }, { file: 'unwritten.html' }]), 'old.html': '<p>old</p>' })
    const pictures = thumbs({ cache, shoot, chrome: () => true })

    // A page asks for the last three of the card at once.
    const asked = await Promise.all(['c', 'd', 'e'].map(name => pictures.of(data, FOLDER, `${name}.html`)))
    assert.deepEqual(asked.map(each => /<p>(\w+)<\/p>/.exec(Buffer.from(each!.png, 'base64').toString())![1]), ['c', 'd', 'e'])
    assert.equal(most, 2)
    // The rest are drawn behind them, in a round of their own: waited for here, as a test may.
    await pictures.warm(data)
    assert.equal(most, 2)
    assert.deepEqual([...order].sort(), ['a', 'b', 'c', 'd', 'e', 'old'], 'each once')
    assert.deepEqual((await kept()).map(name => name.split('/').slice(0, 2).join('/')), ['2026-12-01_old/old.html', ...files.map(name => `${FOLDER}/${name}.html`)])

    // A board deleted, and a design: their pictures go with the next round.
    await rm(join(data, 'designs', FOLDER, 'e.html'))
    await rm(join(data, 'designs', '2026-12-01_old'), { recursive: true })
    await pictures.warm(data)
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
    assert.equal(await thumbs({ cache, shoot, chrome: () => false }).of(data, FOLDER, 'a.html'), null)
    assert.equal(tried, 0)

    const pictures = thumbs({ cache, shoot, chrome: () => true })
    assert.equal(await pictures.of(data, FOLDER, 'a.html'), null)
    assert.equal(await pictures.of(data, FOLDER, 'a.html', true), null)
    await pictures.warm(data)
    assert.equal(tried, 1)
    assert.deepEqual(await kept(), [])
  })
})

test("the pictures are kept in the person's cache folder, not in the project's data", () => {
  assert.equal(thumbsDir({ XDG_CACHE_HOME: '/x/cache', HOME: '/home/ana' }), '/x/cache/openagent/designs')
  assert.equal(thumbsDir({ HOME: '/home/ana' }), '/home/ana/.cache/openagent/designs')
})
