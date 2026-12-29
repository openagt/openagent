import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, type Plugins } from '@openagt/plugins'
import type { AgentAccount, DriverQuota, DriverRateWindow } from '@openagt/agent-driver'
import { memoryStore } from '@openagt/local-data/testing'
import type { AutomationRoom, ScheduledAgentsPlugin } from '@openagt/scheduled-agents/plugin'
import { QUOTA_KEPT_MS, keepQuota } from './limit.js'
import { LINE, usageLimitModule } from './module.js'

const NOW = Date.parse('2026-09-16T14:01:00.000Z')
const DAY = 24 * 60 * 60_000

/** A week four days from its reset, the boundary at 3/7 (43%), `percentUsed` of it gone. */
const week = (percentUsed: number): DriverRateWindow[] => [{ window: 'seven_day', percentUsed, resetsAt: NOW + 4 * DAY }]

/** The plugin in a distribution with a store, on or off, its own Claude login at `own` of its week, each Codex account at what `codex` says. */
function distribution(on: boolean, own = 10, codex: Record<string, number> = {}) {
  const ownQuota = async (): Promise<DriverQuota> => ({ available: true, windows: [{ label: 'Current week (all models)', kind: 'week', percentUsed: own, resetsAt: NOW + 4 * DAY }] })
  return createPlugins([{ module: usageLimitModule({ claudeQuota: ownQuota, codexUsage: async account => week(codex[account.name] ?? 0) }), on }], { store: memoryStore() })
}

/** Where a run on one of `accounts` may go, as Automations asks the plugin: anywhere while it is off. */
async function room(plugins: Plugins, accounts: AgentAccount[], agent = 'claude-code'): Promise<AutomationRoom> {
  const [module] = await plugins.on<ScheduledAgentsPlugin>()
  return (await module?.['scheduled-agents']?.automationLimit?.({ dir: '/project', agent, accounts, now: NOW, settings: plugins.settings })) ?? {}
}

test('a beta plugin kept per computer, off until a person switches it on: off, automations are not held, wherever an account stands', async () => {
  const module = usageLimitModule()
  assert.equal(module.plugin?.scope, 'computer')
  assert.match(module.plugin?.about ?? '', /^Beta\./)
  assert.deepEqual(await room(distribution(false, 99), [{ name: 'This computer' }]), {})
})

test("on, a run goes on the first account under the computer's one line, whoever's it is, and waits with every account past it", async () => {
  const plugins = distribution(true, 60)
  const accounts: AgentAccount[] = [{ name: 'This computer' }, { name: 'Rom', login: 'r', owner: 'brillout', windows: week(45) }]
  // Half a day of the week's allowance past the boundary until it is moved: 43% + 7, so 45% has room.
  assert.deepEqual(await room(plugins, accounts), { account: 'Rom' })
  await plugins.settings.set(LINE, -10)
  const none = await room(plugins, accounts)
  assert.ok('reason' in none)
  assert.match(none.reason, /^every Claude account is past the line \(This computer: .* automations stop at 67% left \(-10 points on the week's pace\); Rom: .*\)$/)
  await plugins.settings.set(LINE, 30)
  assert.deepEqual(await room(plugins, accounts), { account: 'This computer' })
})

test("Codex's accounts are each read from their own home and held to the same line; an agent it cannot read is not held", async () => {
  const plugins = distribution(true, 10, { 'This computer': 80, Work: 20 })
  assert.deepEqual(await room(plugins, [{ name: 'This computer' }, { name: 'Work', login: 'w' }], 'codex'), { account: 'Work' })
  assert.deepEqual(await room(plugins, [{ name: 'This computer' }], 'gemini'), {})
})

test('the line is held to the reach of the handle, and anything but a number reads as unset', () => {
  assert.equal(LINE.parse(80), 50)
  assert.equal(LINE.parse(-80), -50)
  assert.equal(LINE.parse('7'), undefined)
})

test("Claude's quota, read once per project and used again for a while: young, used again; old, read anew; one that could not be made, never kept", async () => {
  let reads = 0
  let answer: DriverQuota = { available: true, windows: [] }
  let now = 1_000_000
  const quota = keepQuota(async () => (reads++, answer), () => now)
  await quota('/a')
  now += QUOTA_KEPT_MS - 1
  await quota('/a')
  assert.equal(reads, 1, 'young: used again')
  await quota('/b')
  assert.equal(reads, 2, "another project's is its own")
  now += 1
  await quota('/a')
  assert.equal(reads, 3, 'old: read anew')
  answer = { available: false, reason: 'fetch-failed' }
  now += QUOTA_KEPT_MS
  assert.deepEqual(await quota('/a'), answer)
  assert.deepEqual(await quota('/a'), answer)
  assert.equal(reads, 5, 'a reading that could not be made is asked again')
})
