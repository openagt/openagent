import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { setTimeout as rest } from 'node:timers/promises'
import type { AppContext } from '@openagt/ui/plugin'
import { memorySettings } from '@openagt/plugins/testing'
import { pluginsWithSessions } from '@openagt/sessions/testing'
import { changeHistory, readHistory } from './history.js'
import { cleanNow, cleanupLifecycle, isCleaning } from './lifecycle.js'

// When a clean-up runs, against this computer's data, a test's own, which has no session.

const host = { settings: memorySettings(), plugins: pluginsWithSessions(), projects: async () => [] }
const looked = async (): Promise<string | undefined> => (await readHistory()).last?.at

/** Look every 10 ms until `done` says so; how long the lifecycle rested before it was stopped. */
async function started(done: () => Promise<boolean>): Promise<void> {
  const stop = new AbortController()
  cleanupLifecycle({ firstMs: 1, lookMs: 10 }).started!({ ...host, signal: stop.signal } as unknown as AppContext)
  try {
    for (let tries = 0; !(await done()); tries++) {
      assert.ok(tries < 500, 'it never came')
      await rest(10)
    }
  } finally {
    stop.abort()
  }
}

test('one clean-up at a time: asked again while one is under way, it is that one', async () => {
  const first = cleanNow(host)
  assert.equal(isCleaning(), true)
  assert.equal(cleanNow(host), first)
  await first
  assert.equal(isCleaning(), false)
  assert.ok(await looked())
})

test('a clean-up is due a day after the last, and not before', async () => {
  const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 60 * 60_000).toISOString()
  const recent = hoursAgo(20)
  await changeHistory(history => ({ ...history, last: { at: recent } }))
  const until = Date.now() + 200
  await started(async () => Date.now() > until)
  assert.equal(await looked(), recent)
  const old = hoursAgo(24)
  await changeHistory(history => ({ ...history, last: { at: old } }))
  await started(async () => (await looked()) !== old && !isCleaning())
})
