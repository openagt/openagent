import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import notificationsBrowser from './module.js'

test("a plugin kept per person: on where the person's row says, starting as the distribution starts it", async () => {
  assert.equal(notificationsBrowser.plugin?.scope, 'person')
  const store = memoryStore()
  const off = createPlugins([{ module: notificationsBrowser }], { store })
  assert.deepEqual((await off.on()).map(module => module.name), [])
  const on = createPlugins([{ module: notificationsBrowser, on: true }], { store })
  assert.deepEqual((await on.on()).map(module => module.name), ['notifications-browser'])
  await on.setEnabled('notifications-browser', false)
  assert.deepEqual((await on.on()).map(module => module.name), [])
})
