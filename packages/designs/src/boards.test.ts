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
import { duplicated, renamed, without } from './boards.js'
import { boardsByHand } from './byhand.js'
import { DesignError, type Design } from './design.js'
import { board, deleteBoard, design, duplicateBoard, renameBoard, restoreBoard } from './server.js'
import { runCli } from './cli.js'

const A = { file: 'a.html', title: 'A · One column', x: 0, y: 0, w: 400, h: 300 }
const B = { file: 'b.html', title: 'B · Side', x: 480, y: 0, w: 400, h: 300 }
const DESIGN: Design = { title: 'Pay', status: 'open', boards: [A, B] }

test("a board's title is changed, a copy of it made beside the others, and it is deleted: not the last one, not the one picked, not one the options are shown in", () => {
  assert.deepEqual(renamed(DESIGN, 'b.html', '  B ·  Summary  ').boards, [A, { ...B, title: 'B · Summary' }])
  assert.throws(() => renamed(DESIGN, 'b.html', '   '), /has a title/)
  assert.throws(() => renamed(DESIGN, 'c.html', 'C'), DesignError)

  // Right after the one it copies in the list, right of every board on the canvas, under a name no board has.
  const { design: twice, copy } = duplicated(DESIGN, 'a.html')
  assert.deepEqual(copy, { ...A, file: 'a-copy.html', title: 'A · One column copy', x: 960 })
  assert.deepEqual(twice.boards.map(each => each.file), ['a.html', 'a-copy.html', 'b.html'])
  assert.equal(duplicated(twice, 'a.html').copy.file, 'a-copy-2.html')

  assert.deepEqual(without(DESIGN, 'a.html'), { design: { ...DESIGN, boards: [B] }, board: A, at: 0 })
  assert.throws(() => without({ ...DESIGN, boards: [A] }, 'a.html'), /at least one board/)
  assert.throws(() => without({ ...DESIGN, status: 'picked', picked: 'a.html' }, 'a.html'), /is picked/)
  assert.throws(() => without({ ...DESIGN, options: [{ id: 'one', title: 'One', board: 'a.html', state: 'one' }] }, 'a.html'), /shows the design's options/)
})

test('from the canvas: a board renamed, copied, deleted and put back is written into the design, its file with it; the agent is told, and reads the design as it is now before it writes it again', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'designs-boards-')))
  try {
    const git = nodeGitRunner()
    await git(['init', '-q', '-b', 'main'], root)
    const data = await dataDir(await dataScopeAt(root))
    const folder = '2026-12-10_pay'
    const dir = join(data, 'designs', folder)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'design.json'), JSON.stringify(DESIGN))
    await writeFile(join(dir, 'a.html'), '<h1>A</h1>')
    await writeFile(join(dir, 'b.html'), '<h1>B</h1>')
    const host = rpcHost({ root, settings: memorySettings() })
    const titles = async () => (await design(host, { folder }))?.design?.boards.map(each => `${each.file}: ${each.title}`)

    assert.ok((await renameBoard(host, { folder, file: 'a.html', title: 'A · Short' })).ok)
    const copied = await duplicateBoard(host, { folder, file: 'a.html' })
    assert.ok(copied.ok && copied.copy === 'a-copy.html')
    assert.deepEqual(await titles(), ['a.html: A · Short', 'a-copy.html: A · Short copy', 'b.html: B · Side'])
    assert.deepEqual(await board(host, { folder, file: 'a-copy.html' }), { html: '<h1>A</h1>' })

    assert.ok((await deleteBoard(host, { folder, file: 'a.html' })).ok)
    assert.deepEqual(await titles(), ['a-copy.html: A · Short copy', 'b.html: B · Side'])
    // Its file is no board of the folder's any more, and is not lost.
    assert.equal(await board(host, { folder, file: 'a.html' }), null)
    assert.deepEqual(Object.keys((await design(host, { folder }))!.written).sort(), ['a-copy.html', 'b.html'])
    assert.equal(await readFile(join(dir, 'a.html.deleted'), 'utf8'), '<h1>A</h1>')
    // Put back: where it stood, as it was.
    assert.ok((await restoreBoard(host, { folder, file: 'a.html' })).ok)
    assert.deepEqual(await titles(), ['a.html: A · Short', 'a-copy.html: A · Short copy', 'b.html: B · Side'])
    assert.deepEqual(await board(host, { folder, file: 'a.html' }), { html: '<h1>A</h1>' })
    assert.deepEqual(await restoreBoard(host, { folder, file: 'a.html' }), { ok: false, error: 'Could not find the deleted board.' })
    assert.deepEqual(await deleteBoard(host, { folder, file: '../x.html' }), { ok: false, error: 'No such board.' })
    // A copy made after one was deleted takes another name: put back, each is the board it was.
    assert.ok((await deleteBoard(host, { folder, file: 'a-copy.html' })).ok)
    const other = await duplicateBoard(host, { folder, file: 'a.html' })
    assert.ok(other.ok && other.copy === 'a-copy-2.html')
    assert.ok((await deleteBoard(host, { folder, file: 'a-copy-2.html' })).ok)
    assert.ok((await restoreBoard(host, { folder, file: 'a-copy.html' })).ok)
    assert.deepEqual(await titles(), ['a.html: A · Short', 'a-copy.html: A · Short copy', 'b.html: B · Side'])

    // The agent's copy of the list of boards is no longer the design's: it is not put over it.
    assert.deepEqual(await boardsByHand(data, folder), ['design.json'])
    const run = async (argv: string[], stdin = '') => {
      const out: string[] = []
      const err: string[] = []
      const code = await runCli(argv, { cwd: root, env: { TMPDIR: root }, stdin: async () => stdin, stdout: line => out.push(line), stderr: line => err.push(line) }, { git })
      return { code, json: out.length ? JSON.parse(out.join('\n')) : undefined, stderr: err.join('\n') }
    }
    const over = await run(['put', `${folder}/design.json`], JSON.stringify(DESIGN))
    assert.equal(over.code, 1)
    assert.equal(over.json.reason, 'changed-by-hand')
    assert.match(over.stderr, /renamed, copied or deleted by hand/)
    const got = await run(['get', folder])
    assert.equal(got.code, 0, got.stderr)
    assert.equal(got.json.design.byHand, true)
    assert.deepEqual(JSON.parse(await readFile(got.json.design.file, 'utf8')).boards.map((each: { file: string }) => each.file), ['a.html', 'a-copy.html', 'b.html'])
    assert.deepEqual(await boardsByHand(data, folder), [])
    assert.equal((await run(['put', `${folder}/design.json`], JSON.stringify(DESIGN))).code, 0)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
