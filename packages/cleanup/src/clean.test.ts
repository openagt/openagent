import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionsHome } from '@openagt/local-data'
import { memoryStore, type MemoryStore } from '@openagt/local-data/testing'
import { memorySettings } from '@openagt/plugins/testing'
import type { ProjectRef, Settings } from '@openagt/plugins'
import { acquireRunLock, deleteRun, findRun, releaseRunLock, writeRun, type RunCard } from '@openagt/sessions'
import { git, pluginsWithSessions, removeRepo, testRepo } from '@openagt/sessions/testing'
import { clean, cleanPnpm, type CleanDeps } from './clean.js'
import { changeHistory, readHistory } from './history.js'
import { ENTIRE, ENTIRE_MONTHS, REBUILDABLE, REBUILDABLE_DAYS, WHOLE, WHOLE_MONTHS } from './settings.js'
import { aged, daysAgo, files, NOW, repository } from './test-folders.js'

// A clean-up of a sessions home made for each test: which sessions' folders it deletes from, what stays in them, and
// what it keeps of it. Whether a process uses a folder, and pnpm, are stood in for.

const there = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

/** A session in no project last used `days` ago, whose folder holds a copy of a repository with 2 MiB of `node_modules`. */
async function session(id: string, days: number, status: RunCard['status'] = 'done', { recorded = true } = {}): Promise<string> {
  const folder = join(sessionsHome(), id)
  await repository(join(folder, 'shop'), ['node_modules', 'dist'])
  await files(folder, ['shop/node_modules/a/index.js'], 2048)
  await files(folder, ['shop/dist/small.js', 'shop/src/unsaved.ts', 'tmp/notes.md'])
  await aged(folder, daysAgo(days))
  const at = daysAgo(days).toISOString()
  if (recorded) assert.ok((await writeRun(sessionsHome(), { id, startedAt: at, endedAt: at, status, intent: `work of ${id}` }, [])).ok)
  return folder
}

interface Setup {
  settings: Settings
  store: MemoryStore
  /** The sessions whose files were thrown away whole. */
  dropped: string[]
  /** The sessions deleted, their record too. */
  deleted: string[]
  pruned: () => number
  run: (deps?: CleanDeps) => Promise<void>
}

/** A clean-up in an empty sessions home, on `projects`; the files of a session are thrown away as `sessions` does, by `drop` when a test says how. */
async function setup(work: (on: Setup) => Promise<void>, projects: ProjectRef[] = [], drop?: () => Promise<void>): Promise<void> {
  await rm(sessionsHome(), { recursive: true, force: true })
  await mkdir(sessionsHome(), { recursive: true })
  const settings = memorySettings()
  const store = memoryStore()
  const dropped: string[] = []
  const deleted: string[] = []
  let pruned = 0
  const plugins = pluginsWithSessions({
    dropFiles: async ({ id }) => {
      await drop?.()
      dropped.push(id)
      await rm(join(sessionsHome(), id), { recursive: true, force: true })
    },
    delete: async ({ id }) => {
      assert.ok(dropped.includes(id), 'its files went first')
      deleted.push(id)
      await deleteRun(sessionsHome(), id)
    },
  })
  const host = { settings, plugins, projects: async () => projects }
  await work({ settings, store, dropped, deleted, pruned: () => pruned, run: deps => clean(host, { now: () => NOW, store, inUse: async () => false, prune: async () => void pruned++, ...deps }) })
}

test("what can be rebuilt goes from a session unused for 14 days, its work stays, and pnpm's store is cleaned after", () =>
  setup(async ({ store, dropped, pruned, run }) => {
    const [old, recent] = [await session('run-old', 15), await session('run-recent', 13)]
    await run()
    assert.deepEqual(await readdir(join(old, 'shop')).then(names => names.sort()), ['.git', '.gitignore', 'dist', 'src'], 'node_modules is gone; a dist of 1 KiB is not worth a build')
    assert.ok(await there(join(old, 'shop/src/unsaved.ts')))
    assert.ok(await there(join(recent, 'shop/node_modules')))
    assert.equal(await there(join(sessionsHome(), '.cleanup')), false, 'nothing of its own is left')
    const { last, untold, pnpmDue } = await readHistory(store)
    assert.deepEqual(last, { at: NOW.toISOString() })
    assert.deepEqual(untold, { 'run-old': { at: NOW.toISOString(), what: 'rebuildable' } })
    assert.deepEqual([pruned(), pnpmDue, dropped], [1, undefined, []])
    // The next finds nothing left to delete: the last clean-up is that one, and the session is still to be told.
    const later = new Date(NOW.getTime() + 60_000)
    await run({ now: () => later })
    const after = await readHistory(store)
    assert.deepEqual(after.last, { at: later.toISOString() })
    assert.deepEqual([after.untold, pruned()], [untold, 1])
  }))

test('what can be rebuilt goes after as many days as a person sets', () =>
  setup(async ({ settings, run }) => {
    const [old, recent] = [await session('run-20', 20), await session('run-3', 3)]
    await settings.set(REBUILDABLE_DAYS, 30)
    await run()
    assert.ok(await there(join(old, 'shop/node_modules')))
    await settings.set(REBUILDABLE_DAYS, 2)
    await run()
    assert.deepEqual([await there(join(old, 'shop/node_modules')), await there(join(recent, 'shop/node_modules'))], [false, false])
  }))

test('a session at work, one that waits for its limit, and a folder another program uses are left as they are', () =>
  setup(async ({ store, run }) => {
    const folders = [await session('run-works', 20, 'running'), await session('run-paused', 20, 'paused'), await session('run-locked', 20), await session('run-open', 20)]
    await acquireRunLock(sessionsHome(), 'run-locked', { pid: process.pid, isAlive: () => true })
    await run({ inUse: async asked => asked.includes(folders[3]!) })
    for (const folder of folders) assert.ok(await there(join(folder, 'shop/node_modules')), folder)
    assert.deepEqual((await readHistory(store)).untold, {})
    await releaseRunLock(sessionsHome(), 'run-locked', process.pid)
    await run()
    assert.deepEqual(Object.keys((await readHistory(store)).untold).sort(), ['run-locked', 'run-open'])
  }))

test('a folder OpenAgent has no record of loses what can be rebuilt once no file was written in it for 14 days, and is never deleted whole', () =>
  setup(async ({ settings, store, dropped, run }) => {
    await settings.set(WHOLE, true)
    const folder = await session('2026-01-02T03-04-05-006Z', 200, 'done', { recorded: false })
    const used = await session('2026-01-03T03-04-05-006Z', 200, 'done', { recorded: false })
    await writeFile(join(used, 'tmp/notes.md'), 'by hand, today')
    await run()
    assert.equal(await there(join(folder, 'shop/node_modules')), false)
    assert.ok(await there(join(folder, 'tmp/notes.md')))
    assert.ok(await there(join(used, 'shop/node_modules')))
    assert.deepEqual(dropped, [])
    assert.deepEqual((await readHistory(store)).untold, { '2026-01-02T03-04-05-006Z': { at: NOW.toISOString(), what: 'rebuildable' } })
  }))

test('whole folders stay until a person switches that on; then those of ended sessions go after as many months as they set, 3 at first', () =>
  setup(async ({ settings, store, dropped, run }) => {
    await settings.set(REBUILDABLE, false)
    await session('run-94', 94)
    await session('run-40', 40)
    await session('run-92', 92)
    await session('run-waits', 94, 'waiting')
    const written = await session('run-written', 94)
    await writeFile(join(written, 'tmp/notes.md'), 'by hand, today')
    await run()
    assert.deepEqual(dropped, [], 'off by default')
    await settings.set(WHOLE, true)
    await run()
    assert.deepEqual(dropped, ['run-94'], 'three months are never under 92 days, whichever they are')
    await settings.set(WHOLE_MONTHS, 1)
    await run({ now: () => new Date(NOW.getTime() + 1) })
    assert.deepEqual(dropped.sort(), ['run-40', 'run-92', 'run-94'])
    const { untold } = await readHistory(store)
    assert.deepEqual(Object.entries(untold).map(([id, { what }]) => `${id} ${what}`).sort(), ['run-40 whole', 'run-92 whole', 'run-94 whole'], 'told when it goes on, though its folder is gone')
    assert.ok(await there(join(written, 'shop/node_modules')), 'what can be rebuilt is switched off')
  }))

test('entire sessions stay until a person switches that on; then those that ended go after as many months as they set, 12 at first, with a folder or none', () =>
  setup(async ({ settings, store, deleted, run }) => {
    await settings.set(REBUILDABLE, false)
    await session('run-400', 400)
    await rm(await session('run-399', 399), { recursive: true })
    await session('run-200', 200)
    await session('run-waits', 400, 'waiting')
    const written = await session('run-written', 400)
    await writeFile(join(written, 'tmp/notes.md'), 'by hand, today')
    await session('2025-01-02T03-04-05-006Z', 400, 'done', { recorded: false })
    await changeHistory(history => ({ ...history, untold: { 'run-399': { at: NOW.toISOString(), what: 'whole' } } }), store)
    await run()
    assert.deepEqual(deleted, [], 'off by default')
    await settings.set(ENTIRE, true)
    await run()
    assert.deepEqual(deleted.sort(), ['run-399', 'run-400'])
    assert.equal(await findRun(sessionsHome(), 'run-400'), undefined)
    assert.equal(await there(join(sessionsHome(), 'run-400')), false)
    await settings.set(ENTIRE_MONTHS, 6)
    await run()
    assert.deepEqual(deleted.sort(), ['run-200', 'run-399', 'run-400'])
    assert.deepEqual((await readHistory(store)).untold, {}, 'nobody is left to tell')
    for (const kept of ['run-waits', 'run-written']) assert.ok(await findRun(sessionsHome(), kept), kept)
    assert.ok(await there(join(sessionsHome(), '2025-01-02T03-04-05-006Z')))
  }))

test("a session's checkout of its project is cleaned as its folder is, and one failure stops no other", async () => {
  const repo = await testRepo()
  try {
    const project: ProjectRef = { id: 'shop', name: 'shop', dir: repo }
    const checkout = join(repo, '.branches', 'agent-run-shop')
    await writeFile(join(repo, '.git', 'info', 'exclude'), 'node_modules\n.branches\n')
    await git(['worktree', 'add', '-q', '-b', 'agent-run-shop', checkout, 'main'], repo)
    await files(checkout, ['node_modules/a/index.js'], 2048)
    await aged(checkout, daysAgo(20))
    await aged(join(repo, '.git', 'worktrees'), daysAgo(20))
    const at = daysAgo(20).toISOString()
    assert.ok((await writeRun(repo, { id: 'run-shop', startedAt: at, endedAt: at, status: 'done', intent: 'fix the shop' }, [])).ok)
    await setup(
      async ({ settings, store, run }) => {
        await settings.set(WHOLE, true)
        await session('run-94', 94)
        await run()
        assert.equal(await there(join(checkout, 'node_modules')), false)
        assert.ok(await there(join(checkout, 'README.md')))
        const { last, untold } = await readHistory(store)
        assert.deepEqual(last, { at: NOW.toISOString(), error: 'Could not clean the session run-94: EACCES: not allowed' })
        assert.deepEqual(untold, { 'run-shop': { at: NOW.toISOString(), what: 'rebuildable' } })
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
  setup(async ({ store, run }) => {
    const folder = await session('run-old', 20)
    const left = join(sessionsHome(), '.cleanup')
    await files(left, ['half/index.js'])
    const stopped = new AbortController()
    stopped.abort()
    await run({ signal: stopped.signal })
    assert.equal(await there(left), false)
    assert.ok(await there(join(folder, 'shop/node_modules')))
    assert.deepEqual((await readHistory(store)).untold, {})
  }))

test("pnpm's store waits for a moment no session is at work: an install under way may be about to use a file of it", () =>
  setup(async ({ store }) => {
    const at = NOW.toISOString()
    assert.ok((await writeRun(sessionsHome(), { id: 'run-installs', startedAt: at, status: 'running' }, [])).ok)
    await acquireRunLock(sessionsHome(), 'run-installs', { pid: process.pid, isAlive: () => true })
    let pruned = 0
    const again = (): Promise<void> => cleanPnpm({ settings: memorySettings(), plugins: pluginsWithSessions(), projects: async () => [] }, { store, prune: async () => void pruned++ })
    await again()
    assert.equal(pruned, 0, 'nothing was deleted: nothing is due')
    await changeHistory(history => ({ ...history, pnpmDue: true }), store)
    await again()
    assert.deepEqual([pruned, (await readHistory(store)).pnpmDue], [0, true])
    await releaseRunLock(sessionsHome(), 'run-installs', process.pid)
    await again()
    assert.deepEqual([pruned, (await readHistory(store)).pnpmDue], [1, undefined])
  }))
