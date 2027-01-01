import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import { memorySettings } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { dataScopeAt, dataDir } from '@openagt/local-data'
import { duplicated } from './boards.js'
import { boardsByHand } from './byhand.js'
import { boardsOn, DesignError, type Design } from './design.js'
import { added, duplicatedPage, movedPage, paged, renamedPage, withoutPage } from './pages.js'
import { completeDesign } from './write.js'
import { addPage, board, comment, comments, deleteBoard, deletePage, design, duplicatePage, exported, movePage, renamePage, restoreBoard, restorePage } from './server.js'

const A = { file: 'a.html', title: 'A · One column', x: 0, y: 0, w: 400, h: 300 }
const B = { file: 'b.html', title: 'B · Side', x: 480, y: 0, w: 400, h: 300 }
const C = { file: 'c.html', title: 'Cart', x: 0, y: 0, w: 400, h: 300, on: 'flow' }
const PLAIN: Design = { title: 'Pay', status: 'open', boards: [A, B] }
const HOME = { id: 'home', title: 'Home' }
const FLOW = { id: 'flow', title: 'Checkout flow' }
const TWO: Design = { title: 'Pay', status: 'open', pages: [HOME, FLOW], boards: [A, C, B] }

const pagesOf = (design: Design) => design.pages?.map(page => `${page.id}: ${page.title}`)
const boardsOf = (design: Design) => design.boards.map(board => `${board.file} on ${board.on}`)

test('a design of one page gets a second: its pages are named then, each board saying its own; a new page is "Page N", by the first number free', () => {
  const { design, page } = added(PLAIN)
  assert.deepEqual(page, { id: 'page-2', title: 'Page 2' })
  assert.deepEqual(pagesOf(design), ['page-1: Page 1', 'page-2: Page 2'])
  assert.deepEqual(boardsOf(design), ['a.html on page-1', 'b.html on page-1'])
  assert.deepEqual(Object.keys(design), ['title', 'status', 'pages', 'boards'])
  // Not a title a page has, nor the id of a deleted page that may come back.
  assert.deepEqual(added({ ...TWO, pages: [HOME, { id: 'page-3', title: 'Page 3' }] }, ['page-4']).page, { id: 'page-5', title: 'Page 4' })
  assert.throws(() => added({ ...PLAIN, pages: Array.from({ length: 40 }, (_, n) => ({ id: `p${n}`, title: `P${n}` })) }), /40 pages at most/)
  // An agent's put of design.json keeps the pages it names.
  assert.deepEqual(completeDesign(JSON.parse(JSON.stringify(TWO)), undefined, { now: '2026-12-10T00:00:00.000Z' }), { title: 'Pay', made: '2026-12-10T00:00:00.000Z', status: 'open', pages: [HOME, FLOW], boards: [A, C, B] })
})

test("a page's title is changed, a copy of it made right after it with its boards where they stand, and it is moved in the pages' order: no board changes page", () => {
  assert.deepEqual(pagesOf(renamedPage(TWO, 'flow', '  The   flow ')), ['home: Home', 'flow: The flow'])
  assert.throws(() => renamedPage(TWO, 'flow', '  '), /A page has a title/)
  assert.throws(() => renamedPage(TWO, 'nope', 'x'), DesignError)
  assert.deepEqual(pagesOf(renamedPage(PLAIN, 'page-1', 'Main')), ['page-1: Main'])

  const copied = duplicatedPage(TWO, 'home')
  assert.deepEqual(copied.page, { id: 'page-3', title: 'Home copy' })
  assert.deepEqual(pagesOf(copied.design), ['home: Home', 'page-3: Home copy', 'flow: Checkout flow'])
  assert.deepEqual(copied.copies, { 'a.html': 'a-copy.html', 'b.html': 'b-copy.html' })
  assert.deepEqual(boardsOn(copied.design, 'page-3'), [
    { ...A, file: 'a-copy.html', on: 'page-3' },
    { ...B, file: 'b-copy.html', on: 'page-3' },
  ])
  assert.deepEqual(duplicatedPage(copied.design, 'home').copies, { 'a.html': 'a-copy-2.html', 'b.html': 'b-copy-2.html' })
  // A page with no board is copied too.
  assert.deepEqual(duplicatedPage(added(PLAIN).design, 'page-2').copies, {})

  // The first page's boards said none: they stay on it when it is the first no more.
  const moved = movedPage(TWO, 'home', 1)
  assert.deepEqual(pagesOf(moved), ['flow: Checkout flow', 'home: Home'])
  assert.deepEqual(boardsOf(moved), ['a.html on home', 'c.html on flow', 'b.html on home'])
  assert.deepEqual(pagesOf(movedPage(TWO, 'flow', -3)), ['flow: Checkout flow', 'home: Home'])
  assert.deepEqual(pagesOf(movedPage(TWO, 'home', 99)), ['flow: Checkout flow', 'home: Home'])

  // A copy of a board stands right of the boards of its own page, on that page.
  assert.deepEqual(duplicated(paged(TWO), 'c.html').copy, { ...C, file: 'c-copy.html', title: 'Cart copy', x: 480 })
})

test('a page is deleted with its boards, also when they are all the design has: not the last page, nor one with the board picked or one the options are shown in', () => {
  const gone = withoutPage(TWO, 'home')
  assert.deepEqual(pagesOf(gone.design), ['flow: Checkout flow'])
  assert.deepEqual(boardsOf(gone.design), ['c.html on flow'])
  assert.deepEqual([gone.page, gone.at], [HOME, 0])
  assert.deepEqual(gone.boards, [
    { board: { ...A, on: 'home' }, at: 0 },
    { board: { ...B, on: 'home' }, at: 2 },
  ])
  // Every board of the design is on it: the design keeps its other page, empty.
  const { design: empty } = withoutPage(added(PLAIN).design, 'page-1')
  assert.deepEqual([pagesOf(empty), empty.boards], [['page-2: Page 2'], []])
  assert.throws(() => withoutPage(PLAIN, 'page-1'), /at least one page/)
  assert.throws(() => withoutPage({ ...TWO, status: 'picked', picked: 'c.html' }, 'flow'), /is picked/)
  assert.throws(() => withoutPage({ ...TWO, options: [{ id: 'one', title: 'One', board: 'c.html', state: 'one' }] }, 'flow'), /A board of this page shows the design's options/)
  assert.throws(() => withoutPage(TWO, 'nope'), /No such page/)
})

test('from the Pages menu: a page added, renamed, copied, moved, deleted and put back is written into the design, its boards with it; the agent is told', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-pages-')))
  try {
    await nodeGitRunner()(['init', '-q', '-b', 'main'], root)
    const data = await dataDir(await dataScopeAt(root))
    const folder = '2026-12-10_pay'
    const dir = join(data, 'designs', folder)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'design.json'), JSON.stringify(PLAIN))
    await writeFile(join(dir, 'a.html'), '<h1>A</h1>')
    await writeFile(join(dir, 'b.html'), '<h1>B</h1>')
    const host = rpcHost({ root, settings: memorySettings() })
    const now = async () => (await design(host, { folder }))!.design!

    const second = await addPage(host, { folder })
    assert.ok(second.ok && second.page === 'page-2')
    assert.deepEqual(pagesOf(await now()), ['page-1: Page 1', 'page-2: Page 2'])
    assert.deepEqual(await boardsByHand(data, folder), ['design.json'])
    assert.ok((await renamePage(host, { folder, page: 'page-2', title: 'Flow' })).ok)
    assert.deepEqual(await renamePage(host, { folder, page: 'page-2', title: ' ' }), { ok: false, error: 'A page has a title.' })

    // A copy of a page: its boards' files copied under new names, where they stood, on the copy.
    const copy = await duplicatePage(host, { folder, page: 'page-1' })
    assert.ok(copy.ok && copy.page === 'page-3')
    assert.deepEqual(pagesOf(await now()), ['page-1: Page 1', 'page-3: Page 1 copy', 'page-2: Flow'])
    assert.deepEqual(boardsOn(await now(), 'page-3'), [
      { ...A, file: 'a-copy.html', on: 'page-3' },
      { ...B, file: 'b-copy.html', on: 'page-3' },
    ])
    assert.deepEqual(await board(host, { folder, file: 'b-copy.html' }), { html: '<h1>B</h1>' })

    assert.ok((await movePage(host, { folder, page: 'page-2', to: 0 })).ok)
    assert.deepEqual(pagesOf(await now()), ['page-2: Flow', 'page-1: Page 1', 'page-3: Page 1 copy'])
    assert.deepEqual(boardsOf(await now()), ['a.html on page-1', 'b.html on page-1', 'a-copy.html on page-3', 'b-copy.html on page-3'])

    // As HTML, a design of several pages is every page's boards; as a picture, the boards of the page asked for.
    const zip = await exported(host, { folder, as: 'html', page: 'page-3' })
    assert.ok(zip.ok)
    const names = Buffer.from(zip.data, 'base64').toString('latin1')
    assert.ok(names.includes('a-copy.html') && names.includes('b.html'))
    assert.deepEqual(await exported(host, { folder, as: 'png', page: 'page-2' }), { ok: false, error: 'Could not make the file: this page has no board yet.' })

    // A note beside the boards keeps the page it was put on.
    const note = await comment(host, { folder, kind: 'note', text: 'Later', at: [10, 10], on: 'page-3' })
    assert.ok(note.ok && note.comment.on === 'page-3')
    const stray = await comment(host, { folder, kind: 'note', text: 'Where', at: [10, 10], on: 'nope' })
    assert.ok(stray.ok && stray.comment.on === undefined)
    assert.equal((await comments(host, { folder })).length, 2)

    // Deleted: the page and its boards are gone from the design, their files kept.
    assert.ok((await deletePage(host, { folder, page: 'page-1' })).ok)
    assert.deepEqual(pagesOf(await now()), ['page-2: Flow', 'page-3: Page 1 copy'])
    assert.deepEqual(boardsOf(await now()), ['a-copy.html on page-3', 'b-copy.html on page-3'])
    assert.equal(await board(host, { folder, file: 'a.html' }), null)
    assert.equal(await readFile(join(dir, 'a.html.deleted'), 'utf8'), '<h1>A</h1>')
    // A page made meanwhile does not take the id the deleted one comes back under.
    const third = await addPage(host, { folder })
    assert.ok(third.ok && third.page === 'page-4')
    // A board deleted on its own is not the page's to bring back.
    assert.ok((await deleteBoard(host, { folder, file: 'b-copy.html' })).ok)

    // Put back: the page where it was in their order, its boards where they were among the others.
    assert.ok((await restorePage(host, { folder, page: 'page-1' })).ok)
    assert.deepEqual(pagesOf(await now()), ['page-2: Flow', 'page-1: Page 1', 'page-3: Page 1 copy', 'page-4: Page 3'])
    assert.deepEqual(boardsOf(await now()), ['a.html on page-1', 'b.html on page-1', 'a-copy.html on page-3'])
    assert.deepEqual(await board(host, { folder, file: 'a.html' }), { html: '<h1>A</h1>' })
    assert.deepEqual(await restorePage(host, { folder, page: 'page-1' }), { ok: false, error: 'Could not find the deleted page.' })
    assert.ok((await restoreBoard(host, { folder, file: 'b-copy.html' })).ok)

    // The last page stays, and so does one with the board picked.
    assert.ok((await deletePage(host, { folder, page: 'page-2' })).ok)
    assert.ok((await deletePage(host, { folder, page: 'page-4' })).ok)
    assert.ok((await deletePage(host, { folder, page: 'page-3' })).ok)
    assert.deepEqual(await deletePage(host, { folder, page: 'page-1' }), { ok: false, error: 'A design needs at least one page.' })
    assert.deepEqual(await deletePage(host, { folder, page: '../x' }), { ok: false, error: 'No such page.' })
    assert.deepEqual(await addPage(host, { folder: '../x' }), { ok: false, error: 'No such design.' })
    assert.deepEqual(await movePage(host, { folder, page: 'page-1', to: Number.NaN }), { ok: false, error: 'No such place.' })
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
