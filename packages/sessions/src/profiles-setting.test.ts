import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PERSON } from '@openagt/local-data'
import { SETTINGS_FILE, settingsAs, settingsIn } from '@openagt/plugins'
import { memorySettings } from '@openagt/plugins/testing'
import { memoryStore } from '@openagt/local-data/testing'
import type { TeamCaller } from '@openagt/team'
import { defaultLogin, PROFILES } from './profiles-setting.js'
import { DEFAULT_PROFILE, isProfileName, profileIdOf, profileOf, profilesIn } from './profiles.js'

test('the profiles: saved with the person, Default first and built in until changed, each module slice kept, the ones the engine takes read strictly; a profile not there is Default', async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  assert.deepEqual(profilesIn(await settings.get(PROFILES)), [{ id: DEFAULT_PROFILE, name: 'Default', options: {} }])
  const reviewer = { id: 'reviewer', name: 'Reviewer', options: { github: { account: 'ada-agent', prBase: 'develop' }, 'agent-driver': { claude: ['Work'], agents: { 'claude-code': { model: 'claude-opus-5-5', effort: 'high' }, codex: { model: 'gpt-5' } } }, skills: { project: 'none' as const, installed: { style: true, notes: false } }, plugins: { without: ['logs', 'tickets'] } } }
  const writer = { id: 'writer', name: 'Writer', options: {} }
  await settings.set(PROFILES, [writer, reviewer, { id: DEFAULT_PROFILE, name: 'Default', options: { 'agent-driver': { codex: ['Home'] } } }])
  const all = profilesIn(await settings.get(PROFILES))
  assert.deepEqual(all.map(profile => profile.id), [DEFAULT_PROFILE, 'reviewer', 'writer'])
  assert.deepEqual(all[0]?.options, { 'agent-driver': { codex: ['Home'] } }, 'Default as it was changed')
  assert.deepEqual(profileOf(all, 'reviewer'), reviewer)
  assert.equal(profileOf(all, 'gone').id, DEFAULT_PROFILE)
  assert.equal(profileOf(all, undefined).id, DEFAULT_PROFILE)

  // What is not a profile, or not an option one holds, is left out.
  await store.save(PERSON, { [SETTINGS_FILE]: JSON.stringify({ 'profiles.saved': [{ id: 'Bad Id', name: 'x', options: {} }, { id: 'ok', name: ' Ok ', options: { github: { account: 7 }, model: 'x', skills: { project: ['a', 3] }, plugins: { without: ['Not A Plugin'] } } }, { id: 'quiet', name: 'Quiet', options: { plugins: { without: ['logs', 'Not A Plugin'] }, skills: { installed: { style: 'yes', '../x': true, notes: false } } } }] }) })
  assert.deepEqual(await settings.get(PROFILES), [{ id: 'ok', name: 'Ok', options: {} }, { id: 'quiet', name: 'Quiet', options: { plugins: { without: ['logs'] }, skills: { installed: { notes: false } } } }])
  // How far its sessions take their work, the account they start on and their repos; none at all is kept where it is a pick over Default's.
  const saved = (options: unknown) => store.save(PERSON, { [SETTINGS_FILE]: JSON.stringify({ 'profiles.saved': [{ id: 'ok', name: 'Ok', options }] }) })
  const picks = { publish: 'nothing', 'agent-driver': { driver: 'codex', agents: { codex: { account: 'Work' } }, claude: [] }, 'git-branches': { repos: [] }, plugins: { without: [] } }
  await saved(picks)
  assert.deepEqual((await settings.get(PROFILES))[0]?.options, picks)
  await saved({ publish: 'soon', 'agent-driver': { model: 'opus', agents: { codex: { account: 7 }, 'claude-code': 'opus' }, codex: [3] }, 'git-branches': { repos: [{ name: 'api', from: '/work/api', base: 7 }, { name: 'web' }] } })
  assert.deepEqual((await settings.get(PROFILES))[0]?.options, { 'git-branches': { repos: [{ name: 'api', from: '/work/api' }] } })
  assert.equal(profileIdOf(' Social Media! '), 'social-media')
  assert.equal(profileIdOf('Équipe sécurité'), 'equipe-securite')
  assert.deepEqual([isProfileName('Reviewer'), isProfileName('!!!'), isProfileName('x'.repeat(41))], [true, false, false])
})

const SULEIMAN: TeamCaller = { login: 'suleimansh', owner: false, owners: ['nitedani'] }

test('the account the Default profile names is each person’s own', async () => {
  const settings = memorySettings()
  assert.equal(await defaultLogin(settings), undefined)
  await settings.set(PROFILES, [{ id: 'default', name: 'Default', options: { github: { account: 'dani-bot' } } }])
  await settingsAs(settings, SULEIMAN).set(PROFILES, [{ id: 'default', name: 'Default', options: { github: { account: 'suleiman-bot' } } }])
  assert.equal(await defaultLogin(settings), 'dani-bot')
  assert.equal(await defaultLogin(settings, SULEIMAN), 'suleiman-bot')
})

test('on a computer shared by a team, the profiles are each person’s own', () => {
  assert.equal(PROFILES.perPerson, true)
})
