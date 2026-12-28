import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { writeFileWhole } from './files.js'
import { foldersOf, type Folders } from './folders.js'
import { localStore } from './local-store.js'
import { dataDir, openData, removeData, writeData } from './scope-data.js'
import { projectScope } from './store.js'

const SHOP = projectScope({ dir: '/home/me/shop', remote: 'example.com/acme/shop' })
const there = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

/** Folders of the test's own: nothing touches the real home. */
async function setup(): Promise<{ folders: Folders; shop: string; cleanup: () => Promise<void> }> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'scope-data-')))
  const folders = foldersOf({ XDG_CONFIG_HOME: base })
  return { folders, shop: join(folders.personal, 'projects', 'example.com', 'acme', 'shop'), cleanup: () => rm(base, { recursive: true, force: true }) }
}

const writeNote = (text: string) => (dir: string) => writeFileWhole(join(dir, 'notes', 'a.md'), text)

test("a project's data is plain files in the personal folder, written and read by its folder", async () => {
  const { folders, shop, cleanup } = await setup()
  try {
    assert.deepEqual(await writeData(SHOP, writeNote('hi\n'), { folders }), { ok: true })
    assert.equal(await dataDir(SHOP, { folders }), shop)
    assert.equal(await readFile(join(shop, 'notes', 'a.md'), 'utf8'), 'hi\n')
    assert.deepEqual(await readdir(folders.personal), ['projects'], 'no lock file')
    const reader = await openData(SHOP, { folders })
    assert.equal(await reader.read('notes/a.md'), 'hi\n')
    assert.equal(await reader.read('notes/b.md'), undefined)
    assert.deepEqual(await reader.list('notes'), ['a.md'])
    assert.deepEqual(await reader.list('none'), [])
  } finally {
    await cleanup()
  }
})

test('a write that fails says why', async () => {
  const { folders, cleanup } = await setup()
  try {
    const failed = await writeData(
      SHOP,
      async () => {
        throw new Error('the op broke')
      },
      { folders },
    )
    assert.deepEqual(failed, { ok: false, error: 'the op broke' })
  } finally {
    await cleanup()
  }
})

test("a project's writes take turns, with each other and with the store's saves of that project: none is lost", async () => {
  const { folders, cleanup } = await setup()
  try {
    const add = (name: string) =>
      writeData(
        SHOP,
        async dir => {
          const file = join(dir, 'names.txt')
          const before = await readFile(file, 'utf8').catch(() => '')
          await new Promise(resolve => setTimeout(resolve, 5))
          await writeFileWhole(file, `${before}${name}\n`)
        },
        { folders },
      )
    const store = localStore({ folders })
    const saved = (name: string) => store.save(SHOP, async files => ({ 'names.txt': `${(await files.read('names.txt')) ?? ''}${name}\n` }))
    await Promise.all([add('ada'), saved('bob'), add('cy'), saved('dee')])
    assert.deepEqual((await store.read(SHOP, 'names.txt'))?.split('\n').filter(Boolean).sort(), ['ada', 'bob', 'cy', 'dee'])
  } finally {
    await cleanup()
  }
})

test("removing a project's data takes its folder", async () => {
  const { folders, shop, cleanup } = await setup()
  try {
    assert.deepEqual(await removeData(SHOP, { folders }), { ok: true })
    await writeData(SHOP, writeNote('kept\n'), { folders })
    assert.deepEqual(await removeData(SHOP, { folders }), { ok: true, removed: shop })
    assert.equal(await there(shop), false)
  } finally {
    await cleanup()
  }
})

test("a project that gets a remote finds the data it kept without one: its sessions' records come with it", async () => {
  const { folders, shop, cleanup } = await setup()
  try {
    const local = projectScope({ dir: '/home/me/shop' })
    assert.deepEqual(await writeData(local, writeNote('kept\n'), { folders }), { ok: true })
    const before = await dataDir(local, { folders })
    assert.equal(await dataDir(SHOP, { folders }), shop)
    assert.equal(await (await openData(SHOP, { folders })).read('notes/a.md'), 'kept\n')
    assert.equal(await there(before), false)
  } finally {
    await cleanup()
  }
})
