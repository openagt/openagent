import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PROFILES } from './profiles-setting.js'
import type { Profile, ProfileOptions } from './profiles.js'
import { memorySettings } from '@openagt/plugins/testing'
import { defaultFirst, defaultsFor, profileAgent, renameInProfiles } from './profile-agent.js'
import { testLogins } from './accounts/test-logins.js'

const CLAUDE = { id: 'claude-code', accounts: testLogins('claude') }
const CODEX = { id: 'codex', accounts: testLogins('codex') }

/** Settings with these profiles saved. */
async function withProfiles(profiles: Record<string, ProfileOptions>) {
  const settings = memorySettings()
  await settings.set(PROFILES, Object.entries(profiles).map(([id, options]): Profile => ({ id, name: id === 'default' ? 'Default' : id, options })))
  return settings
}

test("a session started by no launcher is on what the Default profile has its agent provider start on, whichever agent is that profile's", async () => {
  assert.deepEqual(await defaultsFor(memorySettings(), 'claude-code'), {}, 'nothing picked')
  const settings = await withProfiles({ default: { 'agent-driver': { driver: 'claude-code', context: 500_000, agents: { 'claude-code': { model: 'opus', effort: 'high', account: 'Work' }, codex: { model: 'astra', account: 'Home' } } } } })
  assert.deepEqual(await defaultsFor(settings, 'claude-code'), { model: 'opus', effort: 'high', account: 'Work' })
  assert.deepEqual(await defaultsFor(settings, 'codex'), { model: 'astra', account: 'Home' })
  assert.deepEqual(await defaultFirst(settings, [CLAUDE, CODEX]), { claude: 'Work', codex: 'Home' })
  assert.deepEqual(await defaultFirst(settings, [CODEX]), { codex: 'Home' })
})

test("a session's agent provider is its profile's, over Default's", async () => {
  const agents = { 'claude-code': { model: 'opus' } }
  const settings = await withProfiles({ default: { 'agent-driver': { driver: 'claude-code', context: 'full', agents } }, review: { 'agent-driver': { driver: 'codex' } } })
  assert.deepEqual(await profileAgent(settings), { driver: 'claude-code', context: 'full', agents })
  assert.deepEqual(await profileAgent(settings, 'review'), { driver: 'codex', context: 'full', agents })
})

test('an account renamed is renamed in the profiles that name it, on its own agent provider alone', async () => {
  const settings = await withProfiles({
    default: { 'agent-driver': { claude: ['Work', 'Home'], agents: { 'claude-code': { model: 'opus', account: 'Work' }, codex: { account: 'Work' } } } },
    codex: { 'agent-driver': { codex: ['Work'], agents: { codex: { account: 'Work' } } } },
    plain: {},
  })
  await renameInProfiles(settings, CLAUDE, 'Work', 'Office')
  const [first, codex, plain] = await settings.get(PROFILES)
  assert.deepEqual(first?.options, { 'agent-driver': { claude: ['Office', 'Home'], agents: { 'claude-code': { model: 'opus', account: 'Office' }, codex: { account: 'Work' } } } })
  assert.deepEqual(codex?.options, { 'agent-driver': { codex: ['Work'], agents: { codex: { account: 'Work' } } } })
  assert.deepEqual(plain?.options, {})
})
