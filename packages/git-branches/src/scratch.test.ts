import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nameRepos } from './repo-names.js'
import { diskKiB, dropLeftScratches, dropScratch, leftScratches, openScratch, readScratch, SCRATCH_GOES, scratchFolder, scratchInUse } from './scratch.js'

// A session's scratch folder, `tmp/` in its session's folder: made for its agent's TMPDIR, read
// for the Files pane, measured, and gone with its checkout.

const ID = '2026-12-10T00-00-00-000Z'
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)
/** Nothing uses a scratch folder, or something does. */
const unused = { inUse: async () => false }
const used = { inUse: async () => true }

test("it is made in the session's folder; dropped while empty it goes with the folder it alone held, and all of it when its checkout went", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'scratch-')))
  try {
    const path = await openScratch(home, ID)
    assert.equal(path, join(home, ID, 'tmp'))
    assert.equal(await exists(path), true)
    await dropScratch(home, ID, 'empty', used)
    assert.equal(await exists(path), true, 'an empty one something works in stays')
    await dropScratch(home, ID, 'empty', unused)
    assert.equal(await exists(join(home, ID)), false)

    await openScratch(home, ID)
    await writeFile(join(path, 'notes.txt'), 'x')
    await dropScratch(home, ID, 'empty', unused)
    assert.equal(await exists(join(path, 'notes.txt')), true, 'one holding a file stays')
    await mkdir(join(home, ID, 'site'))
    await dropScratch(home, ID, 'unused', unused)
    assert.deepEqual(await readdir(join(home, ID)), ['site'], 'the copies in the session folder stay')

    // An id that is no run's names no folder: nothing beside the home goes.
    await mkdir(join(home, 'tmp'))
    await dropScratch(join(home, ID), '..', 'all')
    assert.equal(await exists(join(home, 'tmp')), true)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('what it holds is its files, sorted, and the disk it takes; an empty one, or none, holds nothing', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'scratch-')))
  try {
    const path = scratchFolder(home, ID)
    assert.equal(await readScratch(path), undefined)
    await mkdir(join(path, 'shots', 'empty'), { recursive: true })
    assert.equal(await readScratch(path), undefined)
    await writeFile(join(path, 'shots', 'home.png'), Buffer.alloc(64 * 1024))
    await writeFile(join(path, 'a.log'), 'x')
    const read = await readScratch(path)
    assert.deepEqual(read?.files, ['a.log', 'shots/home.png'])
    assert.ok((read?.bytes ?? 0) >= 64 * 1024)
    assert.deepEqual(await readScratch(path, async () => undefined), { files: ['a.log', 'shots/home.png'] }, 'no measure, no size')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('du measures folders together, a folder that is not there adding nothing', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'scratch-')))
  try {
    await mkdir(join(home, 'a'))
    await writeFile(join(home, 'a', 'f'), Buffer.alloc(128 * 1024))
    const one = await diskKiB([join(home, 'a')])
    assert.ok(one !== undefined && one >= 128)
    assert.equal(await diskKiB([join(home, 'a'), join(home, 'gone')]), one)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('no copy of a repo is named as the scratch folder', () => {
  assert.deepEqual(
    nameRepos(['/work/tmp', '/work/site']).map(repo => repo.name),
    ['tmp-2', 'site'],
  )
})

test('one its checkout left while something used it stays, marked with its project, and goes once nothing does; taken back by its session, it is no longer marked; a delete takes it all', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'scratch-')))
  try {
    const path = await openScratch(home, ID)
    await writeFile(join(path, 'index.html'), '<h1>mock</h1>')
    await dropScratch(home, ID, 'unused', { repo: '/work/shop', ...used })
    assert.equal(await exists(join(path, 'index.html')), true, 'a server still serves it')
    assert.equal(await readFile(join(home, ID, SCRATCH_GOES), 'utf8'), '/work/shop')
    assert.deepEqual(await leftScratches(home, '/work/shop'), [path], "its project's card counts it")
    assert.deepEqual(await leftScratches(home, '/work/blog'), [])

    await dropLeftScratches(home, used.inUse)
    assert.equal(await exists(path), true, 'still served: the sweep leaves it')
    await dropLeftScratches(home, unused.inUse)
    assert.equal(await exists(join(home, ID)), false, 'the server stopped: it goes, and the session folder it alone held')

    // Its session goes on before the server stopped: the folder is its own again, never swept.
    await openScratch(home, ID)
    await dropScratch(home, ID, 'unused', { repo: '/work/shop', ...used })
    await openScratch(home, ID)
    assert.equal(await exists(join(home, ID, SCRATCH_GOES)), false)
    await dropLeftScratches(home, unused.inUse)
    assert.equal(await exists(path), true)

    // Deleted: it goes, whatever uses it.
    await dropScratch(home, ID, 'unused', { repo: '/work/shop', ...used })
    await dropScratch(home, ID, 'all', used)
    assert.equal(await exists(join(home, ID)), false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a process the session left running uses its scratch folder by working in it or naming it on its command line; another session's, or one that only has it as its TMPDIR, does not", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'scratch-')))
  const started: ChildProcess[] = []
  /** A process that waits, carrying the session `id`'s mark and TMPDIR. */
  const left = async (id: string, cwd: string, args: string[] = []): Promise<void> => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...args], { cwd, env: { ...process.env, AGENT_ID: id, TMPDIR: scratchFolder(home, ID) }, stdio: 'ignore' })
    started.push(child)
    await new Promise<void>((done, failed) => child.once('spawn', done).once('error', failed))
  }
  try {
    const path = await openScratch(home, ID)
    await mkdir(join(path, 'site'))
    await left(ID, home)
    assert.equal(await scratchInUse(path, ID), false, 'its TMPDIR alone')
    await left('2026-12-10T00-00-00-001Z', join(path, 'site'))
    assert.equal(await scratchInUse(path, ID), false, "another session's")
    await left(ID, home, [`--directory=${join(path, 'site')}`])
    assert.equal(await scratchInUse(path, ID), true, 'named on its command line')
    started.pop()!.kill()
    await left(ID, join(path, 'site'))
    assert.equal(await scratchInUse(path, ID), true, 'working in it')
    assert.equal(await scratchInUse(`${path}-other`, ID), false, 'a folder whose name begins as it does is not it')
  } finally {
    for (const child of started) child.kill()
    await rm(home, { recursive: true, force: true })
  }
})
