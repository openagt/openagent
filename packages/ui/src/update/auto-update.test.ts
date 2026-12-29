import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Settings } from '@openagt/plugins'
import { LOOKS_EVERY, UPDATE_AUTOMATICALLY, watchUpdates } from './auto-update.js'
import type { NextUpdate, Updater, UpdateStep } from './updater.js'

// OpenAgent looks for its updates by itself: a while after it starts and every so often while
// "Update automatically" is off, so the gear says one is out; on, it updates at each look, whatever
// works (#3244). It tells the updater when the next automatic update is (#3216).

/** An updater that counts its looks and its updates, with the switch at `on`, and each tick counted. */
function watched() {
  const seen = { ticks: 0, checks: 0, updates: [] as unknown[], next: undefined as NextUpdate | undefined, on: false }
  const updater: Updater = {
    read: async () => ({ from: 'checkout', running: 'a'.repeat(40), state: { step: 'idle' } }),
    check: async () => (seen.checks++, { step: 'current', at: 'now' }),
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
  return { seen, updater, settings }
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
  const { seen, updater, settings } = watched()
  const app = new AbortController()
  watchUpdates(updater, settings, app.signal, { everyMs: 2, firstMs: 20 })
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
  const { seen, updater, settings } = watched()
  const app = new AbortController()
  watchUpdates(updater, settings, app.signal, { everyMs: 2, firstMs: 20 })
  app.abort()
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(seen.ticks, 0)
})

test('the next look is told: the first, then the one after each', async () => {
  const { seen, updater, settings } = watched()
  const app = new AbortController()
  const started = Date.now()
  /** How long after the start the next look is. */
  const next = (): number => Date.parse(seen.next!.at) - started
  watchUpdates(updater, settings, app.signal, { everyMs: 60_000, firstMs: 50 })
  assert.ok(next() >= 50 && next() < 10_000, `the first look, not in ${next()} ms`)
  await until(() => seen.checks >= 1)
  assert.ok(next() >= 60_000, 'then the one after it')
  app.abort()
})
