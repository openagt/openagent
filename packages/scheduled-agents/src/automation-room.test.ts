import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createHooks, defineModule, type HandlerError } from '@openagt/hooks'
import { memoryStore } from '@openagt/hooks/testing'
import { automationRoom } from './automation-room.js'
import type { AutomationLimit, AutomationLimitArgs, ScheduledAgentsPlugin } from './plugin.js'

// Where a run an automation starts by itself may go, as the plugins that limit automations say (`ScheduledAgentsPlugin`).

const ARGS = { dir: '/project', agent: 'codex', accounts: [{ name: 'This computer' }, { name: 'Work' }], now: 0 }

/** The room as `limits` give it, each a plugin's of its own, in that order. */
function roomOf(limits: AutomationLimit[], errors: HandlerError[] = []) {
  const modules = limits.map((limit, i) => ({ module: defineModule<ScheduledAgentsPlugin>({ name: `limit-${i + 1}`, plugin: { scope: 'computer' }, hooks: {}, 'scheduled-agents': { automationLimit: limit } }), on: true }))
  return automationRoom(createHooks(modules, { store: memoryStore(), onError: error => errors.push(error) }), ARGS)
}

test('with no limit, a run goes wherever runs go; else on the first account a limit names', async () => {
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

test('a limit that throws holds the run back, named, and is told', async () => {
  const errors: HandlerError[] = []
  const throws: AutomationLimit = async () => {
    throw new Error('the usage could not be read')
  }
  assert.deepEqual(await roomOf([throws, async () => ({ account: 'Work' })], errors), { reason: 'limit-1 could not tell: the usage could not be read' })
  assert.deepEqual(errors.map(({ module, hook }) => [module, hook]), [['limit-1', 'scheduled-agents.automationLimit']])
})
