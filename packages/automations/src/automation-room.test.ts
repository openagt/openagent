import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, defineModule, type PluginError } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { automationRoom } from './automation-room.js'
import type { AutomationLimit, AutomationLimitArgs, AutomationsPlugin } from './plugin.js'

// Where a session an automation starts by itself may go, as the plugins that limit automations say (`AutomationsPlugin`).

const ARGS = { dir: '/project', agent: 'codex', accounts: [{ name: 'This computer' }, { name: 'Work' }], usage: async () => undefined, everyAccount: async () => [], now: 0 }

/** The room as `limits` give it, each a plugin's of its own, in that order. */
function roomOf(limits: AutomationLimit[], errors: PluginError[] = []) {
  const modules = limits.map((limit, i) => ({ module: defineModule<AutomationsPlugin>({ name: `limit-${i + 1}`, plugin: { scope: 'computer' }, automations: { automationLimit: limit } }), on: true }))
  const plugins = createPlugins(modules, { store: memoryStore(), onError: error => errors.push(error) })
  return automationRoom(plugins, plugins.settings, ARGS)
}

test('with no limit, a session goes wherever sessions go; else on the first account a limit names', async () => {
  assert.deepEqual(await roomOf([]), {})
  assert.deepEqual(await roomOf([async () => ({})]), {})
  assert.deepEqual(await roomOf([async () => ({}), async () => ({ account: 'Work' }), async () => ({ account: 'This computer' })]), { account: 'Work' })
})

test('the first limit that holds it back says why, and the next is not asked; each is asked with the settings', async () => {
  const asked: AutomationLimitArgs[] = []
  const room = await roomOf([async () => ({ account: 'Work' }), async args => (asked.push(args), { reason: 'past the line' }), async args => (asked.push(args), {})])
  assert.deepEqual(room, { reason: 'past the line' })
  assert.equal(asked.length, 1)
  assert.equal(asked[0]?.agent, 'codex')
  assert.equal(typeof asked[0]?.settings.get, 'function')
})

test('a limit that throws holds the session back, named, and is told', async () => {
  const errors: PluginError[] = []
  const throws: AutomationLimit = async () => {
    throw new Error('the usage could not be read')
  }
  assert.deepEqual(await roomOf([throws, async () => ({ account: 'Work' })], errors), { reason: 'limit-1 failed: the usage could not be read' })
  assert.deepEqual(errors.map(({ module, call }) => [module, call]), [['limit-1', 'automations.automationLimit']])
})
