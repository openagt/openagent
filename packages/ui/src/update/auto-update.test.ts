import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Settings } from '@openagt/hooks'
import { LOOKS_EVERY, UPDATE_AUTOMATICALLY, watchUpdates } from './auto-update.js'
import type { NextUpdate, Updater, UpdateStep } from './updater.js'

// OpenAgent looks for its updates by itself: a while after it starts and every so often while
// "Update automatically" is off, so the gear says one is out; on, it updates at each look, unless a
// session works: then the update that is out waits for it, for so long at most (#3095). It tells the
// updater when the next automatic update is (#3216).

/** An updater that counts its looks and its updates, with the switch at `on`, and each tick counted. */
function watched() {
  const seen = { ticks: 0, checks: 0, updates: [] as unknown[], next: undefined as NextUpdate | undefined, on: false, atWork: false, out: false }
  const updater: Updater = {
    read: async () => ({ from: 'checkout', running: 'a'.repeat(40), state: { step: 'idle' } }),
    check: async () => (seen.checks++, seen.out ? { step: 'available', to: 'b'.repeat(40), behind: 1, at: 'now' } : { step: 'current', at: 'now' }),
    update: async how => (seen.updates.push(how), { step: 'current', at: 'now' } as UpdateStep),
    changes: async () => [],
    list: async () => ({ running: { id: 'a'.repeat(40) }, coming: false, changes: [] }),
    follow: async () => {},
    plan: next => void (seen.next = next),
  }
  const settings = {
    get: async (setting: typeof UPDATE_AUTOMATICALLY) => {
      assert.equal(setting, UPDATE_AUTOMATICALLY)
      seen.ticks++
      return seen.on
    },
  } as unknown as Settings
  return { seen, updater, settings, atWork: async () => seen.atWork }
}

/** Wait until `done` says so. */
async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('waited too long')
    await new Promise(resolve => setTimeout(resolve, 2))
  }
}

test('off, it looks a while after the start and every so often, and updates nothing; on, an automatic update at each look; stopped with the app', async () => {
  const { seen, updater, settings, atWork } = watched()
  const app = new AbortController()
  watchUpdates(updater, settings, app.signal, { atWork, everyMs: 2, firstMs: 20 })
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(seen.ticks, 0, 'not while it starts')
  await until(() => seen.ticks > LOOKS_EVERY)
  assert.deepEqual(seen.updates, [], 'none while off')
  assert.ok(seen.checks >= 2, 'looked at its first tick, and again')
  assert.ok(seen.checks <= Math.ceil(seen.ticks / LOOKS_EVERY), 'not at every tick')
  seen.on = true
  await until(() => seen.updates.length >= 2)
  assert.deepEqual(seen.updates[0], { auto: true })
  app.abort()
  await new Promise(resolve => setTimeout(resolve, 10))
  const after = seen.ticks
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(seen.ticks, after, 'none once the app stopped')
})

test('a dashboard that stops before its first look never looks', async () => {
  const { seen, updater, settings, atWork } = watched()
  const app = new AbortController()
  watchUpdates(updater, settings, app.signal, { atWork, everyMs: 2, firstMs: 20 })
  app.abort()
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(seen.ticks, 0)
})

test('on, an update that is out waits while a session works, and goes as soon as none does, before the next tick', async () => {
  const { seen, updater, settings, atWork } = watched()
  Object.assign(seen, { on: true, atWork: true })
  const app = new AbortController()
  // The ticks are far apart: only the looks of an update that waits can start it.
  watchUpdates(updater, settings, app.signal, { atWork, everyMs: 40, firstMs: 1, holdLookMs: 2, holdMaxMs: 60_000 })
  await until(() => seen.checks >= 1)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(seen.updates, [], 'none is out: nothing waits, nothing updates')
  seen.out = true
  await until(() => seen.checks >= 2)
  const looked = seen.checks
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(seen.updates, [], 'it waits while a session works')
  assert.equal(seen.checks, looked, 'and does not look at the newest again while it waits')
  seen.atWork = false
  await until(() => seen.updates.length >= 1)
  assert.deepEqual(seen.updates[0], { auto: true })
  app.abort()
})

test('on, an update that waited long enough goes, whatever works; switched off, it waits no more', async () => {
  const { seen, updater, settings, atWork } = watched()
  Object.assign(seen, { on: true, atWork: true, out: true })
  const app = new AbortController()
  watchUpdates(updater, settings, app.signal, { atWork, everyMs: 5, firstMs: 1, holdLookMs: 2, holdMaxMs: 30 })
  await until(() => seen.checks >= 1)
  assert.deepEqual(seen.updates, [], 'not at once')
  await until(() => seen.updates.length >= 1)
  seen.on = false
  await new Promise(resolve => setTimeout(resolve, 15))
  const after = seen.updates.length
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(seen.updates.length, after, 'off, no update goes, however long one waited')
  app.abort()
})

test('a session whose work cannot be read counts as at work: the update waits', async () => {
  const { seen, updater, settings } = watched()
  Object.assign(seen, { on: true, out: true })
  const app = new AbortController()
  watchUpdates(updater, settings, app.signal, { atWork: async () => Promise.reject(new Error('no list')), everyMs: 2, firstMs: 1, holdLookMs: 2, holdMaxMs: 60_000 })
  await until(() => seen.checks >= 1)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(seen.updates, [])
  app.abort()
})

test('the next automatic update is the first look, then the next tick; one that waits for a session says so, and when it goes at the latest', async () => {
  const { seen, updater, settings, atWork } = watched()
  Object.assign(seen, { on: true, atWork: true })
  const app = new AbortController()
  const started = Date.now()
  /** How long after the start the next one is, and whether it waits. */
  const next = (): { ms: number; waits: boolean } => ({ ms: Date.parse(seen.next!.at) - started, waits: seen.next!.waits === true })
  watchUpdates(updater, settings, app.signal, { atWork, everyMs: 200, firstMs: 50, holdLookMs: 2, holdMaxMs: 60_000 })
  const first = next()
  assert.ok(first.ms >= 50 && first.ms < 150, `the first look, not in ${first.ms} ms`)
  assert.equal(first.waits, false)
  await until(() => seen.checks >= 1)
  assert.ok(next().ms >= 240, 'then the next tick')
  assert.equal(next().waits, false, 'none is out: none waits')
  seen.out = true
  await until(() => next().waits)
  assert.ok(next().ms >= 60_000, 'at the latest once it waited the longest it may')
  seen.atWork = false
  await until(() => seen.updates.length >= 1)
  assert.equal(next().waits, false)
  assert.ok(next().ms < 60_000, 'it went: the next tick again')
  app.abort()
})
