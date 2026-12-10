import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nameRepos } from './repo-names.js'
import { diskKiB, dropScratch, openScratch, readScratch, scratchFolder } from './scratch.js'

// A session's scratch folder, `tmp/` in its session's folder: made for its agent's TMPDIR, read
// for the Files pane, measured, and gone with its checkout.

const ID = '2026-12-10T00-00-00-000Z'
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

test("it is made in the session's folder; dropped while empty it goes with the folder it alone held, and all of it when asked", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'scratch-')))
  try {
    const path = await openScratch(home, ID)
    assert.equal(path, join(home, ID, 'tmp'))
    assert.equal(await exists(path), true)
    await dropScratch(home, ID, false)
    assert.equal(await exists(join(home, ID)), false)

    await openScratch(home, ID)
    await writeFile(join(path, 'notes.txt'), 'x')
    await dropScratch(home, ID, false)
    assert.equal(await exists(join(path, 'notes.txt')), true, 'one holding a file stays')
    await mkdir(join(home, ID, 'site'))
    await dropScratch(home, ID, true)
    assert.deepEqual(await readdir(join(home, ID)), ['site'], 'the copies in the session folder stay')

    // An id that is no run's names no folder: nothing beside the home goes.
    await mkdir(join(home, 'tmp'))
    await dropScratch(join(home, ID), '..', true)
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
