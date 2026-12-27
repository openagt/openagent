import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PROFILES, type Profile, type ProfileOptions } from '@openagt/hooks'
import { memorySettings } from '@openagt/hooks/testing'
import { defaultFirst, defaultsFor, profileAgent, renameInProfiles } from './profile-agent.js'
import { testLogins } from '@openagt/agent-driver/testing'

const CLAUDE = { id: 'claude-code', accounts: testLogins('claude') }
const CODEX = { id: 'codex', accounts: testLogins('codex') }

/** Settings with these profiles saved. */
async function withProfiles(profiles: Record<string, ProfileOptions>) {
  const settings = memorySettings()
  await settings.set(PROFILES, Object.entries(profiles).map(([id, options]): Profile => ({ id, name: id === 'default' ? 'Default' : id, options })))
  return settings
}

test("a run started by no launcher is on the Default profile's model, effort and account where that profile is on its coding agent, and on the agent's own elsewhere", async () => {
  assert.deepEqual(await defaultsFor(memorySettings(), 'claude-code'), {}, 'nothing picked')
  const settings = await withProfiles({ default: { 'agent-driver': { driver: 'claude-code', model: 'opus', effort: 'high', account: 'Work', context: 500_000 } } })
  assert.deepEqual(await defaultsFor(settings, 'claude-code'), { model: 'opus', effort: 'high', account: 'Work' })
  assert.deepEqual(await defaultsFor(settings, 'codex'), {})
  assert.deepEqual(await defaultFirst(settings, [CLAUDE, CODEX]), { claude: 'Work' })
  assert.deepEqual(await defaultFirst(settings, [CODEX]), {})
})

test("a session's coding agent is its profile's, over Default's", async () => {
  const settings = await withProfiles({ default: { 'agent-driver': { driver: 'claude-code', model: 'opus', context: 'full' } }, review: { 'agent-driver': { driver: 'codex' } } })
  assert.deepEqual(await profileAgent(settings), { driver: 'claude-code', model: 'opus', context: 'full' })
  assert.deepEqual(await profileAgent(settings, 'review'), { driver: 'codex', context: 'full' })
})

test('an account renamed is renamed in the profiles that name it, on its own coding agent alone', async () => {
  const settings = await withProfiles({
    default: { 'agent-driver': { driver: 'claude-code', account: 'Work', claude: ['Work', 'Home'] } },
    codex: { 'agent-driver': { driver: 'codex', account: 'Work', codex: ['Work'] } },
    plain: {},
  })
  await renameInProfiles(settings, CLAUDE, 'Work', 'Office')
  const [first, codex, plain] = await settings.get(PROFILES)
  assert.deepEqual(first?.options, { 'agent-driver': { driver: 'claude-code', account: 'Office', claude: ['Office', 'Home'] } })
  assert.deepEqual(codex?.options, { 'agent-driver': { driver: 'codex', account: 'Work', codex: ['Work'] } })
  assert.deepEqual(plain?.options, {})
})
