import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createHooks } from '@openagt/hooks'
import { memoryStore } from '@openagt/hooks/testing'
import notificationsBrowser from './module.js'

test("a plugin kept per person, with no step of a run: on where the person's row says, starting as the distribution starts it", async () => {
  assert.equal(notificationsBrowser.plugin?.scope, 'person')
  assert.deepEqual(notificationsBrowser.hooks, {})
  const store = memoryStore()
  const off = createHooks([{ module: notificationsBrowser }], { store })
  assert.deepEqual((await off.on()).map(module => module.name), [])
  const on = createHooks([{ module: notificationsBrowser, on: true }], { store })
  assert.deepEqual((await on.on()).map(module => module.name), ['notifications-browser'])
  await on.setEnabled('notifications-browser', false)
  assert.deepEqual((await on.on()).map(module => module.name), [])
})
