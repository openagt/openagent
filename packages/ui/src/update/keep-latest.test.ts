import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createHooks } from '@openagt/hooks'
import { memoryStore } from '@openagt/hooks/testing'
import { KEEP_LATEST, keepLatest } from './keep-latest.js'
import type { CheckoutUpdater, UpdateStep } from './updater.js'

// Keep this machine on the latest main (#2452): off by default; on, origin's main is looked at every few minutes.

test('off, nothing is looked at; on, an automatic update at each look; stopped with the app', async () => {
  const hooks = createHooks([{ module: { name: 'test-store', hooks: { 'store.backend': memoryStore() } } }])
  const asked: unknown[] = []
  const updater: CheckoutUpdater = {
    read: async () => ({ commit: 'a'.repeat(40), state: { step: 'idle' } }),
    check: async () => ({ step: 'current', at: 'now' }),
    update: async how => (asked.push(how), { step: 'current', at: 'now' } as UpdateStep),
    commits: async () => [],
  }
  const app = new AbortController()
  keepLatest(updater, hooks.settings, app.signal, 20)
  await new Promise(resolve => setTimeout(resolve, 70))
  assert.deepEqual(asked, [], 'off by default')
  await hooks.settings.set(KEEP_LATEST, true)
  await new Promise(resolve => setTimeout(resolve, 70))
  assert.ok(asked.length >= 2)
  assert.deepEqual(asked[0], { auto: true })
  app.abort()
  const seen = asked.length
  await new Promise(resolve => setTimeout(resolve, 70))
  assert.equal(asked.length, seen, 'none once the app stopped')
})
