import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, type Plugins } from '@openagt/plugins'
import type { AgentAccount, UsageWindow } from '@openagt/agent-driver'
import { memoryStore } from '@openagt/local-data/testing'
import type { AutomationRoom, AutomationsPlugin } from '@openagt/automations/plugin'
import { LIMITS, limitsOn, roomOn, type LimitedAccount, type Limits, type SavedLimits } from './limits.js'
import automationUsageLimitModule from './module.js'

const NOW = Date.parse('2026-09-16T14:01:00.000Z')
const DAY = 24 * 60 * 60_000

/** A week `left` percent of it left, `days` from its reset: on pace at 50% by default. */
const week = (left: number, days = 3.5): UsageWindow => ({ window: 'seven_day', percentUsed: 100 - left, resetsAt: NOW + days * DAY })

const ROM: AgentAccount = { name: 'This computer' }
const DANI: AgentAccount = { name: 'Dani', login: 'd', added: '2026-09-01T10:00:00Z' }
const CODEX: AgentAccount = { name: 'Rom C' }

/** The plugin in a distribution with a store, on or off, with `limits` saved. */
async function distribution(limits: SavedLimits = {}, on = true): Promise<Plugins> {
  const plugins = createPlugins([{ module: automationUsageLimitModule, on }], { store: memoryStore() })
  await plugins.settings.set(LIMITS, limits)
  return plugins
}

interface Asked {
  agent?: string
  model?: string
  /** The accounts a session may take: all of its agent provider's unless said. */
  free?: AgentAccount[]
}

/** Where a session may go, as Automations asks the plugin, each account as full as `read` says, one it does not name unread; and which were read. */
async function room(plugins: Plugins, read: Record<string, UsageWindow[]>, { agent = 'claude-code', model, free }: Asked = {}): Promise<{ room: AutomationRoom; asked: string[] }> {
  const asked: string[] = []
  const usageOf = async ({ name }: AgentAccount) => (asked.push(name), read[name])
  const every = [[ROM, 'claude-code'], [DANI, 'claude-code'], [CODEX, 'codex']] as const
  const [module] = await plugins.on<AutomationsPlugin>()
  const accounts = free ?? every.filter(([, of]) => of === agent).map(([account]) => account)
  const answer = await module?.automations?.automationLimit?.({
    dir: '/project',
    agent,
    ...(model !== undefined ? { model } : {}),
    accounts,
    usage: usageOf,
    everyAccount: async () => every.map(([account, of]) => ({ agent: of, account, usage: () => usageOf(account) })),
    now: NOW,
    settings: plugins.settings,
  })
  return { room: answer ?? {}, asked }
}

const off: Limits = { left: { on: false, at: 20 }, speed: { on: false, at: 'slow-down-a-lot' } }

test('a beta plugin kept per computer, off until a person switches it on: off, automations are not held, however little is left', async () => {
  assert.equal(automationUsageLimitModule.plugin?.scope, 'computer')
  assert.match(automationUsageLimitModule.plugin?.about ?? '', /^Beta\./)
  assert.deepEqual(await room(await distribution({}, false), { 'This computer': [week(1)] }), { room: {}, asked: [] })
})

test("at first, each agent provider's accounts together have both limits, and neither all of them nor a single one has any", () => {
  for (const scope of ['claude', 'codex'] as const) assert.deepEqual(limitsOn(scope, {}), { left: { on: true, at: 20 }, speed: { on: true, at: 'slow-down-a-lot' } })
  for (const scope of ['all', 'claude:own'] as const) assert.deepEqual(limitsOn(scope, {}), off)
})

test("an agent provider's accounts count together: one nearly used up holds nothing back while the others have enough", async () => {
  const plugins = await distribution()
  assert.deepEqual(await room(plugins, { 'This computer': [week(10)], Dani: [week(90)] }), { room: { account: 'This computer' }, asked: ['This computer', 'Dani'] })
  assert.deepEqual((await room(plugins, { 'This computer': [week(10, 0.5)], Dani: [week(30, 0.5)] })).room, { reason: 'Claude: 20% left, and automations stop at 20% left' })
  assert.deepEqual((await room(plugins, { 'This computer': [week(10, 0.5)], Dani: [week(32, 0.5)] })).room, { account: 'This computer' })
})

test('the speedometer stops them too, with much left: 60% of a week is too little on its first day', async () => {
  const read = { 'Rom C': [week(60, 6)] }
  assert.deepEqual((await room(await distribution(), read, { agent: 'codex' })).room, { reason: 'Codex: "Slow down a lot", and automations stop at "Slow down a lot"' })
  assert.deepEqual((await room(await distribution({ codex: { speed: off.speed } }), read, { agent: 'codex' })).room, { account: 'Rom C' })
  // A little too fast stops them only where the limit says so, and a lot does there as well.
  const little = { 'Rom C': [week(40)] }
  assert.deepEqual((await room(await distribution(), little, { agent: 'codex' })).room, { account: 'Rom C' })
  const strict = await distribution({ codex: { speed: { on: true, at: 'slow-down-a-little' } } })
  assert.deepEqual((await room(strict, little, { agent: 'codex' })).room, { reason: 'Codex: "Slow down a little", and automations stop at "Slow down a little"' })
  assert.ok('reason' in (await room(strict, read, { agent: 'codex' })).room)
})

test('a limit on all the accounts together counts every agent provider, whichever the session is on; without one, the others are not read', async () => {
  const read = { 'This computer': [week(100)], Dani: [week(100)], 'Rom C': [week(5, 0.5)] }
  assert.deepEqual(await room(await distribution(), read), { room: { account: 'This computer' }, asked: ['This computer', 'Dani'] })
  const all = await distribution({ all: { left: { on: true, at: 50 } } })
  assert.deepEqual((await room(all, { ...read, 'This computer': [week(40)], Dani: [week(60)] })).room, { reason: 'all accounts together: 35% left, and automations stop at 50% left' })
  assert.deepEqual((await room(all, read)).asked, ['This computer', 'Dani', 'Rom C'])
})

test('a limit on one account passes over it for the next, whatever it is called, and with none left says why of each', async () => {
  const limit = { left: { on: true, at: 50 } } as const
  const read = { 'This computer': [week(45)], Dani: [week(48)] }
  const own = await distribution({ 'claude:own': limit })
  assert.deepEqual((await room(own, read)).room, { account: 'Dani' })
  const both = await distribution({ 'claude:own': limit, [`claude:${DANI.added}`]: limit })
  assert.deepEqual((await room(both, read)).room, { reason: 'This computer: 45% left, and automations stop at 50% left; Dani: 48% left, and automations stop at 50% left' })
})

test('one picked for the automation is the only one a session may take, and the others still count', async () => {
  const plugins = await distribution({ 'claude:own': { left: { on: true, at: 20 } } })
  assert.deepEqual((await room(plugins, { 'This computer': [week(10)], Dani: [week(90)] }, { free: [ROM] })).room, { reason: 'This computer: 10% left, and automations stop at 20% left' })
  assert.deepEqual((await room(await distribution(), { 'This computer': [week(10)], Dani: [week(90)] }, { free: [ROM] })).room, { account: 'This computer' })
})

test('one used up is passed over, limits or none: a session would stop on it at once', async () => {
  const none = await distribution({ claude: off })
  assert.deepEqual((await room(none, { 'This computer': [week(0)], Dani: [week(3)] })).room, { account: 'Dani' })
  assert.deepEqual((await room(none, { 'This computer': [week(0)], Dani: [week(0)] })).room, { reason: 'This computer: used up; Dani: used up' })
})

test('with no reading, a limit that is on holds them back, as there is no telling what is spare; one that is off does not', async () => {
  assert.deepEqual((await room(await distribution(), {})).room, { reason: 'the usage of Claude could not be read' })
  assert.deepEqual((await room(await distribution(), { Dani: [week(90)] })).room, { account: 'This computer' }, 'the ones read count')
  assert.deepEqual((await room(await distribution({ claude: off }), {})).room, { account: 'This computer' })
})

test("the week of the session's own model counts where it is the fuller one, and no other model's (#1619)", async () => {
  const read = { 'This computer': [week(90), { window: 'seven_day_opus', percentUsed: 90 }] }
  const asked = { free: [ROM] }
  const plugins = await distribution({ claude: { speed: off.speed } })
  assert.deepEqual((await room(plugins, read, { ...asked, model: 'claude-opus-5-6' })).room, { reason: 'Claude: 10% left, and automations stop at 20% left' })
  assert.deepEqual((await room(plugins, read, { ...asked, model: 'claude-sonnet-5-6' })).room, { account: 'This computer' })
  assert.deepEqual((await room(plugins, read, asked)).room, { account: 'This computer' })
})

test('a plan with only a month counts by it; an agent provider whose accounts no limit counts is never held', async () => {
  const month = (left: number): UsageWindow[] => [{ window: 'thirty_day', percentUsed: 100 - left, resetsAt: NOW + 15 * DAY }]
  assert.deepEqual((await room(await distribution(), { 'Rom C': month(55) }, { agent: 'codex' })).room, { account: 'Rom C' })
  assert.ok('reason' in (await room(await distribution(), { 'Rom C': month(15) }, { agent: 'codex' })).room)
  assert.deepEqual(await room(await distribution(), {}, { agent: 'opencode', free: [ROM] }), { room: {}, asked: [] })
})

test('what was saved by hand and says no limit is left out, and the rest of it stands', () => {
  const left = { on: true, at: 30 }
  assert.deepEqual(LIMITS.parse({ claude: { left, speed: { on: true, at: 'faster' } }, 'codex:own': { left: { on: 'yes', at: 30 } }, gemini: { left } }), { claude: { left }, 'codex:own': {} })
  assert.deepEqual([LIMITS.parse('20'), LIMITS.parse([]), LIMITS.parse(null)], [undefined, undefined, undefined])
  assert.deepEqual(limitsOn('claude', { claude: { left: { on: false, at: 30 } } }), { left: { on: false, at: 30 }, speed: { on: true, at: 'slow-down-a-lot' } })
})

test('what stops them, for the page to say: all the accounts together before the agent provider, and that before each account', () => {
  const counted = { capacity: 1, percentUsed: 90, lasts: 7 * DAY, resetsAt: NOW + DAY }
  const accounts: LimitedAccount[] = [{ scope: 'claude:own', name: 'Rom', counted, free: true }]
  const stoppedBy = (saved: SavedLimits) => {
    const on = roomOn({ list: 'claude', name: 'Claude', accounts, every: accounts, saved, now: NOW })
    return 'reason' in on ? on.stoppedBy : on.account
  }
  const left = { on: true, at: 20 } as const
  assert.equal(stoppedBy({ all: { left }, 'claude:own': { left } }), 'all')
  assert.equal(stoppedBy({ 'claude:own': { left } }), 'agent')
  assert.equal(stoppedBy({ claude: off, 'claude:own': { left } }), 'accounts')
  assert.equal(stoppedBy({ claude: off }), 'claude:own')
})
