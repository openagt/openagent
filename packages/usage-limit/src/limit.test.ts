import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, type Plugins } from '@openagt/plugins'
import type { AgentAccount, UsageWindow } from '@openagt/agent-driver'
import { memoryStore } from '@openagt/local-data/testing'
import type { AutomationRoom, AutomationsPlugin } from '@openagt/automations/plugin'
import { LINE, daysOf, keptWords, limitAt, pointsOf } from './line.js'
import usageLimitModule from './module.js'

const NOW = Date.parse('2026-09-16T14:01:00.000Z')
const DAY = 24 * 60 * 60_000

/** A week four days from its reset, the boundary at 3/7 (43%), `percentUsed` of it gone. */
const week = (percentUsed: number): UsageWindow[] => [{ window: 'seven_day', percentUsed, resetsAt: NOW + 4 * DAY }]

const ROM: AgentAccount = { name: 'This computer' }
const DANI: AgentAccount = { name: 'Dani', login: 'd', owner: 'dani' }

/** The plugin in a distribution with a store, on or off. */
const distribution = (on: boolean): Plugins => createPlugins([{ module: usageLimitModule, on }], { store: memoryStore() })

/** Where a session on one of `accounts` may go, as Automations asks the plugin, each account as full as `used` says, one it does not name unread; and which were read. */
async function room(plugins: Plugins, accounts: AgentAccount[], used: Record<string, number>): Promise<{ room: AutomationRoom; read: string[] }> {
  const read: string[] = []
  const usage = async ({ name }: AgentAccount) => (read.push(name), used[name] === undefined ? undefined : week(used[name]))
  const [module] = await plugins.on<AutomationsPlugin>()
  return { room: (await module?.automations?.automationLimit?.({ dir: '/project', agent: 'claude-code', accounts, usage, now: NOW, settings: plugins.settings })) ?? {}, read }
}

test('a beta plugin kept per computer, off until a person switches it on: off, automations are not held, wherever an account stands', async () => {
  assert.equal(usageLimitModule.plugin?.scope, 'computer')
  assert.match(usageLimitModule.plugin?.about ?? '', /^Beta\./)
  assert.deepEqual(await room(distribution(false), [ROM], { 'This computer': 99 }), { room: {}, read: [] })
})

test("on, a session goes on the first account under the computer's one line, whoever's it is, and waits with every account past it", async () => {
  const plugins = distribution(true)
  const used = { 'This computer': 60, Dani: 45 }
  // Half a day of the week's allowance past the boundary until it is moved: 43% + 7, so 45% has room.
  assert.deepEqual(await room(plugins, [ROM, DANI], used), { room: { account: 'Dani' }, read: ['This computer', 'Dani'] })
  await plugins.settings.set(LINE, pointsOf(-1))
  const none = (await room(plugins, [ROM, DANI], used)).room
  assert.ok('reason' in none)
  assert.match(none.reason, /^automations can use no account now \(This computer: .* 71% is kept for you on day 4 of the week; Dani: .*\)$/)
  await plugins.settings.set(LINE, 30)
  assert.deepEqual(await room(plugins, [ROM, DANI], used), { room: { account: 'This computer' }, read: ['This computer'] }, 'the first has room: the next is not read')
})

test('an added account is held to how full it is now, not to what its last session saw: it may have been used elsewhere since (#3177)', async () => {
  const added = { ...DANI, windows: [{ window: 'seven_day', percentUsed: 10, resetsAt: NOW + 4 * DAY }], windowsAt: NOW - DAY }
  const { room: none } = await room(distribution(true), [added], { Dani: 90 })
  assert.ok('reason' in none)
  assert.match(none.reason, /Dani: Current week \(all models\) has 10% left,/)
})

test('an account that cannot be read now is passed over, and with no other the session waits', async () => {
  const plugins = distribution(true)
  assert.deepEqual((await room(plugins, [ROM, DANI], { Dani: 10 })).room, { account: 'Dani' })
  assert.deepEqual((await room(plugins, [ROM], {})).room, { reason: 'automations can use no account now (This computer: its usage could not be read)' })
})

test('the line is held to half days, three and a half either way, and anything but a number reads as unset', () => {
  assert.equal(LINE.parse(80), 50)
  assert.equal(LINE.parse(-80), -50)
  // One set in points before it was days: the half day nearest to it.
  assert.equal(LINE.parse(-12), pointsOf(-1))
  assert.equal(LINE.parse('7'), undefined)
})

test("what the line keeps for the person by the end of an account's week, in words", () => {
  assert.deepEqual([-3.5, -1, -0.5, 0, 0.5, 1, 1.5, 2].map(keptWords), [
    'At least 50% of each week',
    'At least 14% of each week',
    'At least 7% of each week',
    'Nothing by the end of the week',
    'Nothing in the last ½ day of the week',
    'Nothing in the last day of the week',
    'Nothing in the last 1½ days of the week',
    'Nothing in the last 2 days of the week',
  ])
  assert.deepEqual([-3.5, -0.5, 0, 2].map(days => daysOf(pointsOf(days))), [-3.5, -0.5, 0, 2])
})

test('the words are true of the limit: what it leaves at the end of a week, and when it reaches the whole of it', () => {
  const dayOf = (days: number): number => days * (100 / 7)
  assert.equal(Math.round(100 - limitAt(100, pointsOf(-1))), 14)
  assert.equal(limitAt(100, 0), 100)
  for (const days of [0.5, 1, 1.5, 2]) {
    assert.ok(limitAt(dayOf(7 - days) + 0.001, pointsOf(days)) >= 100, `${days}`)
    assert.ok(limitAt(dayOf(7 - days) - 0.1, pointsOf(days)) < 100, `${days}`)
  }
})
