import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { COMPUTER, PERSON, projectScope, scopeKey } from '@openagt/local-data'
import { defineSetting, enabledSetting, ownEnabledSetting, SETTINGS_FILE, settingsAs, settingsIn } from './settings.js'
import type { ProjectRef } from './project-ref.js'
import { memoryStore } from '@openagt/local-data/testing'
import { guestOf, ownedFor, ownsIt, readCallersWith, teamCallerOf, type TeamCaller } from '@openagt/team'

// Settings through the store: each scope's own file, the default until something is set, and a
// file a person broke by hand that never stops a module.

const pace = defineSetting<number>({ key: 'scheduled-agents.pace', scope: 'project', default: 6, parse: value => (typeof value === 'number' && value > 0 ? value : undefined) })
const editor = defineSetting<string>({ key: 'projects.editor', scope: 'computer', default: 'code', parse: value => (typeof value === 'string' ? value : undefined) })
const name = defineSetting<string>({ key: 'user-info.name', scope: 'person', default: '', parse: value => (typeof value === 'string' ? value : undefined) })

const P1: ProjectRef = { id: 'p1', name: 'One', dir: '/projects/one' }
const P2: ProjectRef = { id: 'p2', name: 'Two', dir: '/projects/two' }

function fresh() {
  const store = memoryStore()
  return { store, settings: settingsIn(store) }
}

test("a setting is its default until it is set, and each scope keeps its own", async () => {
  const { store, settings } = fresh()
  assert.equal(await settings.get(pace, P1), 6)
  await settings.set(pace, 2, P1)
  await settings.set(editor, 'zed')
  await settings.set(name, 'Ada')
  assert.equal(await settings.get(pace, P1), 2)
  assert.equal(await settings.get(pace, P2), 6, 'another project has its own')
  assert.equal(await settings.get(editor), 'zed')
  assert.equal(await settings.get(name), 'Ada')
  assert.deepEqual(store.files(projectScope(P1)), { [SETTINGS_FILE]: '{\n  "scheduled-agents.pace": 2\n}\n' })
  assert.deepEqual(Object.keys(store.files(COMPUTER)), [SETTINGS_FILE])
  assert.deepEqual(Object.keys(store.files(PERSON)), [SETTINGS_FILE])
  assert.deepEqual(
    store.saves.map(save => scopeKey(save.scope)),
    ['project:local/projects/one', 'computer', 'person'],
  )
})

test('a setting kept per project needs its project', async () => {
  const { settings } = fresh()
  await assert.rejects(settings.get(pace), /scheduled-agents.pace is kept per project/)
  await assert.rejects(settings.set(pace, 3), /scheduled-agents.pace is kept per project/)
})

test('nothing is saved over a file a person left torn, as the settings it holds would be lost: the save says why', async () => {
  const { store, settings } = fresh()
  const torn = '{\n  "projects.editor": "zed",,\n}\n'
  await store.save(COMPUTER, { [SETTINGS_FILE]: torn })
  await assert.rejects(settings.set(editor, 'vim'), /^Error: Not saved: \/.+\/settings\.json was edited and is not valid JSON, and saving would lose what it holds\. Correct it, then try again \(.*position/)
  assert.equal(store.files(COMPUTER)[SETTINGS_FILE], torn)
})

test('a value that is not valid reads as the default, and a broken file as no setting set', async () => {
  const { settings } = fresh()
  const store = memoryStore()
  const broken = settingsIn(store)
  await store.save(projectScope(P1), { [SETTINGS_FILE]: '{"scheduled-agents.pace": -1}' })
  assert.equal(await broken.get(pace, P1), 6)
  await store.save(projectScope(P1), { [SETTINGS_FILE]: '{ torn' })
  assert.equal(await broken.get(pace, P1), 6)
  await store.save(projectScope(P1), { [SETTINGS_FILE]: '[1, 2]' })
  assert.equal(await broken.get(pace, P1), 6)
  await broken.set(pace, 4, P1)
  assert.equal(await broken.get(pace, P1), 4, 'a save writes the file whole again')
  assert.equal(await settings.get(pace, P1), 6)
})

test('two saves of one scope at once keep both settings', async () => {
  const { settings } = fresh()
  const other = defineSetting<string>({ key: 'projects.terminal', scope: 'computer', default: '', parse: value => (typeof value === 'string' ? value : undefined) })
  await Promise.all([settings.set(editor, 'zed'), settings.set(other, 'ghostty')])
  assert.equal(await settings.get(editor), 'zed')
  assert.equal(await settings.get(other), 'ghostty')
})

test("a setting's key is its module's name, a dot, then its own name", () => {
  for (const key of ['tickets', 'Tickets.enabled', 'tickets.', 'tickets..enabled', 'tickets enabled']) {
    assert.throws(() => defineSetting({ key, scope: 'person', default: 0, parse: () => undefined }), /is no setting key/, key)
  }
})

test("a plugin's Enabled row is off unless the distribution starts the plugin on, and only true or false is read", async () => {
  const { settings } = fresh()
  const off = enabledSetting('tickets', 'computer', false)
  const on = enabledSetting('ask', 'computer', true)
  assert.equal(off.key, 'tickets.enabled')
  assert.equal(await settings.get(off), false)
  assert.equal(await settings.get(on), true)
  assert.equal(off.parse('yes'), undefined)
  assert.equal(off.parse(false), false)
})

test("a plugin's own row in a project is none until it is saved, and none again once none is", async () => {
  const { settings } = fresh()
  const own = ownEnabledSetting('tickets')
  assert.equal(await settings.get(own, P1), undefined)
  await settings.set(own, false, P1)
  assert.equal(await settings.get(own, P1), false)
  assert.equal(await settings.get(own, P2), undefined)
  await settings.set(own, undefined, P1)
  assert.equal(await settings.get(own, P1), undefined)
})

test('on a computer shared by a team, a pick kept per person is each teammate’s own; the first owner’s is the computer’s', async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  const agent = defineSetting<string>({ key: 'agent-driver.picked', scope: 'computer', default: 'claude', perPerson: true, parse: value => (typeof value === 'string' ? value : undefined) })
  let caller: TeamCaller | undefined
  readCallersWith(() => caller)
  try {
    caller = { login: 'suleimansh', owner: true, first: true, owners: ['suleimansh'] }
    await settings.set(agent, 'codex')
    await settings.set(editor, 'zed')
    caller = { login: 'BrillOut', owner: false, owners: ['suleimansh'] }
    assert.equal(await settings.get(agent), 'claude', 'a teammate starts from the default, not the owner’s pick')
    await settings.set(agent, 'claude-opus')
    assert.equal(await settings.get(editor), 'zed', 'a setting not kept per person is the computer’s for everyone')
    caller = { login: 'BrillOut', owner: true, owners: ['suleimansh', 'BrillOut'] }
    assert.equal(await settings.get(agent), 'claude-opus', 'made an owner, a teammate keeps their own pick')
    caller = undefined
    assert.equal(await settings.get(agent), 'codex', 'with no team, the computer’s')
    assert.deepEqual(JSON.parse((await store.read(COMPUTER, SETTINGS_FILE))!), { 'agent-driver.picked': 'codex', 'agent-driver.picked@brillout': 'claude-opus', 'projects.editor': 'zed' })
  } finally {
    readCallersWith(() => undefined)
  }
})

test('a process acting for nobody, a scheduler, reads a pick kept per person as the teammate it names has it', async () => {
  const store = memoryStore()
  const settings = settingsIn(store)
  const agent = defineSetting<string>({ key: 'agent-driver.picked', scope: 'computer', default: 'claude', perPerson: true, parse: value => (typeof value === 'string' ? value : undefined) })
  await store.save(COMPUTER, async () => ({ [SETTINGS_FILE]: JSON.stringify({ 'agent-driver.picked': 'opus high', 'agent-driver.picked@brillout': 'opus xhigh', 'projects.editor': 'zed' }) }))
  const rom = settingsAs(settings, { login: 'BrillOut', owner: false, owners: ['suleimansh'] })
  assert.equal(await rom.get(agent), 'opus xhigh')
  assert.equal(await rom.get(editor), 'zed', 'a setting not kept per person is the computer’s')
  assert.equal(await settingsAs(settings, { login: 'suleimansh', owner: true, first: true, owners: ['suleimansh'] }).get(agent), 'opus high', 'the owner’s is the computer’s')
  assert.equal(await settingsAs(settings, guestOf('brillout', ['suleimansh'])).get(agent), 'opus high', 'a guest’s is the computer’s, whatever their login')
  assert.equal(await settings.get(agent), 'opus high', 'the settings themselves are left as they read')
})

test("a guest, a collaborator on no team whose words started a session, goes on this computer's things: every account is for them, and they survive the session's environment", () => {
  const guest = guestOf('someone', ['suleimansh'])
  assert.deepEqual(guest, { login: 'someone', owner: false, owners: ['suleimansh'], guest: true })
  assert.equal(ownedFor(guest, { owner: 'brillout' }), true)
  assert.equal(ownsIt(guest, {}), true)
  assert.equal(ownsIt({ login: 'someone', owner: false, owners: ['suleimansh'] }, {}), false, 'a member does not own the owners’')
  assert.deepEqual(teamCallerOf(JSON.parse(JSON.stringify(guest))), guest)
})
