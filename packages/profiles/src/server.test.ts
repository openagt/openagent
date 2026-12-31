import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PROFILES } from '@openagt/sessions'
import { rpcKind, type RpcComputerHost } from '@openagt/ui/rpc'
import { computerRpcHost } from '@openagt/ui/testing'
import { profiles, removeProfile, saveProfile } from './server.js'

// The profiles' functions, against a store kept in memory.

function computer(): RpcComputerHost {
  return computerRpcHost()
}

test('the list only reads; every other function changes something', () => {
  assert.equal(rpcKind(profiles), 'read')
  for (const fn of [saveProfile, removeProfile]) assert.equal(rpcKind(fn), 'act')
})

test('profiles saved at the same moment, from two tabs, are all saved, and a new name and new options of one are both kept', async () => {
  const host = computer()
  await Promise.all(['One', 'Two', 'Three'].map(name => saveProfile(host, { name })))
  await Promise.all([saveProfile(host, { id: 'one', name: 'First' }), saveProfile(host, { id: 'one', options: { publish: 'branch' } }), removeProfile(host, { id: 'two' })])
  assert.deepEqual((await profiles(host, {})).slice(1), [{ id: 'one', name: 'First', options: { publish: 'branch' } }, { id: 'three', name: 'Three', options: {} }])
})

test('a profile saved, edited and removed, Default never; a name taken or that gives no id is refused', async () => {
  const host = computer()
  assert.deepEqual(await profiles(host, {}), [{ id: 'default', name: 'Default', options: {} }])

  // Saved under the id its name gives, with the person, its options as the modules' controls wrote them; a profile of its own is never one.
  const options = { github: { account: 'octo-agent' }, 'agent-driver': { claude: ['Dani'] }, skills: { project: 'none' as const } }
  assert.deepEqual(await saveProfile(host, { name: ' Social Media ', options: { ...options, profiles: { profile: 'x' } } as typeof options }), { ok: true, id: 'social-media' })
  assert.deepEqual(await host.settings.get(PROFILES), [{ id: 'social-media', name: 'Social Media', options }])
  assert.deepEqual(await saveProfile(host, { name: 'social media!', options: {} }), { ok: false, error: 'There is already an agent profile named Social Media. Pick another name.' })
  assert.deepEqual((await profiles(host, {})).map(profile => profile.id), ['default', 'social-media'])

  // Edited under its own id, renamed too; Default keeps its name.
  assert.deepEqual(await saveProfile(host, { id: 'social-media', name: 'Social', options: { plugins: { without: ['logs', 'ask'] } } }), { ok: true, id: 'social-media' })
  assert.deepEqual((await profiles(host, {}))[1], { id: 'social-media', name: 'Social', options: { plugins: { without: ['logs', 'ask'] } } })
  assert.deepEqual(await saveProfile(host, { id: 'default', name: 'Default', options: { github: { account: 'octo' } } }), { ok: true, id: 'default' })
  assert.deepEqual((await profiles(host, {}))[0], { id: 'default', name: 'Default', options: { github: { account: 'octo' } } })
  assert.deepEqual(await saveProfile(host, { id: 'default', name: 'Boss', options: {} }), { ok: false, error: 'Default keeps its name.' })
  assert.deepEqual(await saveProfile(host, { name: 'Default', options: {} }), { ok: false, error: 'There is already an agent profile named Default. Pick another name.' })
  assert.match((await saveProfile(host, { id: 'gone', name: 'Gone', options: {} }) as { error: string }).error, /was removed/)
  assert.deepEqual(await saveProfile(host, { name: '!!!', options: {} }), { ok: false, error: 'A name needs at least one letter (a-z) or digit, and at most 40 characters.' })

  assert.deepEqual(await removeProfile(host, { id: 'social-media' }), { ok: true })
  assert.deepEqual((await profiles(host, {})).map(profile => profile.id), ['default'])
  assert.equal((await removeProfile(host, { id: 'default' })).ok, false)
  assert.equal((await removeProfile(host, { id: '../x' })).ok, false)
})

test('how far its sessions take their work is saved with a profile, "Off" too; another word is not', async () => {
  const host = computer()
  await saveProfile(host, { id: 'default', name: 'Default', options: { publish: 'nothing' } })
  assert.deepEqual((await profiles(host, {}))[0]?.options, { publish: 'nothing' })
  await saveProfile(host, { id: 'default', name: 'Default', options: { publish: 'soon' as never, github: { account: 'octo' } } })
  assert.deepEqual((await profiles(host, {}))[0]?.options, { github: { account: 'octo' } })
})

test('a save of a profile there is changes only what it names: its name, or its options (#3078)', async () => {
  const host = computer()
  const options = { github: { account: 'octo' } }
  await saveProfile(host, { name: 'Reviewer', options })
  assert.deepEqual(await saveProfile(host, { id: 'reviewer', name: 'Careful reviewer' }), { ok: true, id: 'reviewer' })
  assert.deepEqual((await profiles(host, {}))[1], { id: 'reviewer', name: 'Careful reviewer', options })
  assert.deepEqual(await saveProfile(host, { id: 'reviewer', options: { plugins: { without: ['logs'] } } }), { ok: true, id: 'reviewer' })
  assert.deepEqual((await profiles(host, {}))[1], { id: 'reviewer', name: 'Careful reviewer', options: { plugins: { without: ['logs'] } } })
  // A new one needs a name, and starts with no option of its own.
  assert.equal((await saveProfile(host, { options: {} })).ok, false)
  assert.deepEqual(await saveProfile(host, { name: 'Social' }), { ok: true, id: 'social' })
  assert.deepEqual((await profiles(host, {})).find(profile => profile.id === 'social'), { id: 'social', name: 'Social', options: {} })
})
