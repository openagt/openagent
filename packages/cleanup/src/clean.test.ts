import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionsHome } from '@openagt/local-data'
import { memoryStore, type MemoryStore } from '@openagt/local-data/testing'
import { memorySettings } from '@openagt/plugins/testing'
import type { ProjectRef, Settings } from '@openagt/plugins'
import { acquireSessionLock, deleteSession, findSession, releaseSessionLock, writeSession, type SessionCard } from '@openagt/sessions'
import { git, pluginsWithSessions, removeRepo, testRepo } from '@openagt/sessions/testing'
import type { AppContext } from '@openagt/ui/plugin'
import { clean, cleanPnpm, type CleanDeps } from './clean.js'
import { changeHistory, readHistory } from './history.js'
import { cleanNow, cleanupLifecycle } from './lifecycle.js'
import { ENTIRE, ENTIRE_MONTHS, REBUILDABLE, REBUILDABLE_DAYS, WHOLE, WHOLE_MONTHS } from './settings.js'
import { aged, daysAgo, files, NOW, repository } from './test-folders.js'

// A clean-up of a sessions home made for each test: which sessions' folders it deletes from, what stays in them, and
// what it keeps of it. Whether a process uses a folder, and pnpm, are stood in for.

const there = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

/** A session in no project last used `days` ago, whose folder holds a copy of a repository with 2 MiB of `node_modules`. */
async function session(id: string, days: number, status: SessionCard['status'] = 'done', { recorded = true } = {}): Promise<string> {
  const folder = join(sessionsHome(), id)
  await repository(join(folder, 'shop'), ['node_modules', 'dist'])
  await files(folder, ['shop/node_modules/a/index.js'], 2048)
  await files(folder, ['shop/dist/small.js', 'shop/src/unsaved.ts', 'tmp/notes.md'])
  await aged(folder, daysAgo(days))
  const at = daysAgo(days).toISOString()
  if (recorded) assert.ok((await writeSession(sessionsHome(), { id, startedAt: at, endedAt: at, status, intent: `work of ${id}` }, [])).ok)
  return folder
}

interface Setup {
  settings: Settings
  store: MemoryStore
  /** The sessions whose folder was deleted. */
  folders: string[]
  /** The sessions deleted, their record too. */
  deleted: string[]
  pruned: () => number
  run: (deps?: CleanDeps) => Promise<void>
}

/** A clean-up in an empty sessions home, on `projects`; a session's folder is deleted as `sessions` does, after `before` when a test gives one. */
async function setup(work: (on: Setup) => Promise<void>, projects: ProjectRef[] = [], before?: () => Promise<void>): Promise<void> {
  await rm(sessionsHome(), { recursive: true, force: true })
  await mkdir(sessionsHome(), { recursive: true })
  const settings = memorySettings()
  const store = memoryStore()
  const folders: string[] = []
  const deleted: string[] = []
  let pruned = 0
  const plugins = pluginsWithSessions({
    deleteFolder: async ({ id }) => {
      await before?.()
      folders.push(id)
      await rm(join(sessionsHome(), id), { recursive: true, force: true })
    },
    delete: async ({ id }) => {
      assert.ok(folders.includes(id), 'its folder went first')
      deleted.push(id)
      await deleteSession(sessionsHome(), id)
    },
  })
  const host = { settings, plugins, projects: async () => projects }
  await work({ settings, store, folders, deleted, pruned: () => pruned, run: deps => clean(host, { now: () => NOW, store, inUse: async () => false, prune: async () => void pruned++, ...deps }) })
}

test("what can be rebuilt goes from a session unused for 14 days, its work stays, and pnpm's store is cleaned after", () =>
  setup(async ({ store, folders, pruned, run }) => {
    const [old, recent] = [await session('session-old', 15), await session('session-recent', 13)]
    await run()
    assert.deepEqual(await readdir(join(old, 'shop')).then(names => names.sort()), ['.git', '.gitignore', 'dist', 'src'], 'node_modules is gone; a dist of 1 KiB is not worth a build')
    assert.ok(await there(join(old, 'shop/src/unsaved.ts')))
    assert.ok(await there(join(recent, 'shop/node_modules')))
    assert.equal(await there(join(sessionsHome(), '.cleanup')), false, 'nothing of its own is left')
    assert.deepEqual(await readHistory(store), { last: { at: NOW.toISOString() } })
    assert.deepEqual([pruned(), folders], [1, []])
    // The next finds nothing left to delete: the last clean-up is that one.
    const later = new Date(NOW.getTime() + 60_000)
    await run({ now: () => later })
    assert.deepEqual(await readHistory(store), { last: { at: later.toISOString() } })
    assert.equal(pruned(), 1)
  }))

test('what can be rebuilt goes after as many days as a person sets', () =>
  setup(async ({ settings, run }) => {
    const [old, recent] = [await session('session-20', 20), await session('session-3', 3)]
    await settings.set(REBUILDABLE_DAYS, 30)
    await run()
    assert.ok(await there(join(old, 'shop/node_modules')))
    await settings.set(REBUILDABLE_DAYS, 2)
    await run()
    assert.deepEqual([await there(join(old, 'shop/node_modules')), await there(join(recent, 'shop/node_modules'))], [false, false])
  }))

test('a session at work, one that waits for its limit, and a folder another program uses are left as they are', () =>
  setup(async ({ run }) => {
    const folders = [await session('session-works', 20, 'running'), await session('session-paused', 20, 'paused'), await session('session-locked', 20), await session('session-open', 20)]
    await acquireSessionLock(sessionsHome(), 'session-locked', { pid: process.pid, isAlive: () => true })
    await run({ inUse: async asked => asked.includes(folders[3]!) })
    const left = (): Promise<boolean[]> => Promise.all(folders.map(folder => there(join(folder, 'shop/node_modules'))))
    assert.deepEqual(await left(), [true, true, true, true])
    await releaseSessionLock(sessionsHome(), 'session-locked', process.pid)
    await run()
    assert.deepEqual(await left(), [true, true, false, false])
  }))

test('a folder OpenAgent has no record of loses what can be rebuilt once no file was written in it for 14 days, and is never deleted whole', () =>
  setup(async ({ settings, folders, run }) => {
    await settings.set(WHOLE, true)
    const folder = await session('2026-01-02T03-04-05-006Z', 200, 'done', { recorded: false })
    const used = await session('2026-01-03T03-04-05-006Z', 200, 'done', { recorded: false })
    await writeFile(join(used, 'tmp/notes.md'), 'by hand, today')
    await run()
    assert.equal(await there(join(folder, 'shop/node_modules')), false)
    assert.ok(await there(join(folder, 'tmp/notes.md')))
    assert.ok(await there(join(used, 'shop/node_modules')))
    assert.deepEqual(folders, [])
  }))

test('whole folders stay until a person switches that on; then those of ended sessions go after as many months as they set, 3 at first', () =>
  setup(async ({ settings, folders, run }) => {
    await settings.set(REBUILDABLE, false)
    await session('session-94', 94)
    await session('session-40', 40)
    await session('session-92', 92)
    await session('session-waits', 94, 'waiting')
    const written = await session('session-written', 94)
    await writeFile(join(written, 'tmp/notes.md'), 'by hand, today')
    await run()
    assert.deepEqual(folders, [], 'off by default')
    await settings.set(WHOLE, true)
    await run()
    assert.deepEqual(folders, ['session-94'], 'three months are never under 92 days, whichever they are')
    await settings.set(WHOLE_MONTHS, 1)
    await run({ now: () => new Date(NOW.getTime() + 1) })
    assert.deepEqual(folders.sort(), ['session-40', 'session-92', 'session-94'])
    assert.ok(await there(join(written, 'shop/node_modules')), 'what can be rebuilt is switched off')
  }))

test('entire sessions stay until a person switches that on; then those that ended go after as many months as they set, 12 at first, with a folder or none', () =>
  setup(async ({ settings, deleted, run }) => {
    await settings.set(REBUILDABLE, false)
    await session('session-400', 400)
    await rm(await session('session-399', 399), { recursive: true })
    await session('session-200', 200)
    await session('session-waits', 400, 'waiting')
    const written = await session('session-written', 400)
    await writeFile(join(written, 'tmp/notes.md'), 'by hand, today')
    await session('2025-01-02T03-04-05-006Z', 400, 'done', { recorded: false })
    await run()
    assert.deepEqual(deleted, [], 'off by default')
    await settings.set(ENTIRE, true)
    await run()
    assert.deepEqual(deleted.sort(), ['session-399', 'session-400'])
    assert.equal(await findSession(sessionsHome(), 'session-400'), undefined)
    assert.equal(await there(join(sessionsHome(), 'session-400')), false)
    await settings.set(ENTIRE_MONTHS, 6)
    await run()
    assert.deepEqual(deleted.sort(), ['session-200', 'session-399', 'session-400'])
    for (const kept of ['session-waits', 'session-written']) assert.ok(await findSession(sessionsHome(), kept), kept)
    assert.ok(await there(join(sessionsHome(), '2025-01-02T03-04-05-006Z')))
  }))

test("a session's checkout of its project is cleaned as its folder is, and one failure stops no other", async () => {
  const repo = await testRepo()
  try {
    const project: ProjectRef = { id: 'shop', name: 'shop', dir: repo }
    const checkout = join(repo, '.branches', 'agent-session-shop')
    await writeFile(join(repo, '.git', 'info', 'exclude'), 'node_modules\n.branches\n')
    await git(['worktree', 'add', '-q', '-b', 'agent-session-shop', checkout, 'main'], repo)
    await files(checkout, ['node_modules/a/index.js'], 2048)
    await aged(checkout, daysAgo(20))
    await aged(join(repo, '.git', 'worktrees'), daysAgo(20))
    const at = daysAgo(20).toISOString()
    assert.ok((await writeSession(repo, { id: 'session-shop', startedAt: at, endedAt: at, status: 'done', intent: 'fix the shop' }, [])).ok)
    await setup(
      async ({ settings, store, run }) => {
        await settings.set(WHOLE, true)
        await session('session-94', 94)
        await run()
        assert.equal(await there(join(checkout, 'node_modules')), false)
        assert.ok(await there(join(checkout, 'README.md')))
        assert.deepEqual((await readHistory(store)).last, { at: NOW.toISOString(), error: 'Could not clean the session session-94: EACCES: not allowed' })
      },
      [project],
      async () => {
        throw new Error('EACCES: not allowed')
      },
    )
  } finally {
    await removeRepo(repo)
  }
})

test('what a clean-up cut short left is deleted by the next, and one asked to stop ends', () =>
  setup(async ({ run }) => {
    const folder = await session('session-old', 20)
    const left = join(sessionsHome(), '.cleanup')
    await files(left, ['half/index.js'])
    const stopped = new AbortController()
    stopped.abort()
    await run({ signal: stopped.signal })
    assert.equal(await there(left), false)
    assert.ok(await there(join(folder, 'shop/node_modules')))
  }))

test('on a full disk, where nothing can be written, it cleans up all the same, and is kept once there is room', () =>
  setup(async ({ store, run }) => {
    const folder = await session('session-old', 20)
    let full = true
    const filling: MemoryStore = { ...store, save: async (...given) => (full && (await there(join(folder, 'shop/node_modules'))) ? Promise.reject(new Error('ENOSPC: no space left on device')) : ((full = false), store.save(...given))) }
    await run({ store: filling })
    assert.equal(await there(join(folder, 'shop/node_modules')), false)
    const { last } = await readHistory(store)
    assert.equal(last?.at, NOW.toISOString())
  }))

test('what a person switches off while it cleans up stays from then on', async () => {
  let on: Setup | undefined
  await setup(
    async setup => {
      on = setup
      await setup.settings.set(REBUILDABLE, false)
      await setup.settings.set(WHOLE, true)
      for (const id of ['session-a', 'session-b', 'session-c']) await session(id, 100)
      await setup.run()
      assert.equal(setup.folders.length, 1)
    },
    [],
    async () => on!.settings.set(WHOLE, false),
  )
})

test('a clean-up a person asked for ends too once Cleanup is switched off, or OpenAgent stops', () =>
  setup(async ({ settings, store }) => {
    const folder = await session('session-old', 20)
    const off = new AbortController()
    const host = { settings, plugins: pluginsWithSessions(), projects: async () => [] }
    cleanupLifecycle({ firstMs: 60_000, lookMs: 60_000 }).started!({ ...host, signal: off.signal } as unknown as AppContext)
    off.abort()
    await cleanNow(host, { now: () => NOW, store, inUse: async () => false, prune: async () => undefined })
    assert.ok(await there(join(folder, 'shop/node_modules')))
  }))

test("pnpm's store waits for a moment no session is at work: an install under way may be about to use a file of it", () =>
  setup(async ({ store }) => {
    const at = NOW.toISOString()
    assert.ok((await writeSession(sessionsHome(), { id: 'session-installs', startedAt: at, status: 'running' }, [])).ok)
    await acquireSessionLock(sessionsHome(), 'session-installs', { pid: process.pid, isAlive: () => true })
    let pruned = 0
    const again = (): Promise<void> => cleanPnpm({ settings: memorySettings(), plugins: pluginsWithSessions(), projects: async () => [] }, { store, prune: async () => void pruned++ })
    await again()
    assert.equal(pruned, 0, 'nothing was deleted: nothing is due')
    await changeHistory(history => ({ ...history, pnpmDue: true }), store)
    await again()
    assert.deepEqual([pruned, (await readHistory(store)).pnpmDue], [0, true])
    await releaseSessionLock(sessionsHome(), 'session-installs', process.pid)
    await again()
    assert.deepEqual([pruned, (await readHistory(store)).pnpmDue], [1, undefined])
  }))
