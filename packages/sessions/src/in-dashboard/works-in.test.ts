import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { DEFAULT_PROFILE } from '../profiles.js'
import { PROFILES } from '../profiles-setting.js'
import { memorySettings } from '@openagt/plugins/testing'
import { worksInOf } from './works-in.js'

// Where a session a person starts from the dashboard on this computer works (#2963).

test("a session works in the project's folder until \"When it finishes\" is at Commit or further, which takes a branch of its own, unless its Start names the place", async () => {
  const settings = memorySettings()
  for (const publish of [undefined, 'folder', 'nothing'] as const) assert.deepEqual(await worksInOf({}, publish, { settings }), { place: 'folder' }, publish)
  for (const publish of ['commit', 'branch', 'pr', 'merge'] as const) assert.deepEqual(await worksInOf({}, publish, { settings }), { place: 'branch' }, publish)
  // A Start that names the place has it.
  assert.deepEqual(await worksInOf({ 'git-branches': { worksIn: 'branch' } }, 'folder', { settings }), { place: 'branch' })
  assert.deepEqual(await worksInOf({ 'git-branches': { worksIn: 'folder' } }, 'pr', { settings }), { place: 'folder' })
})

test('a session takes a branch of its own, and is told why, when it starts from a branch picked or leaves out some of the project’s skills', async () => {
  const settings = memorySettings()
  const started = '“Project’s folder” isn’t available because you picked a branch.'
  assert.deepEqual(await worksInOf({ 'git-branches': { base: 'develop' } }, 'folder', { settings }), { place: 'branch', why: started })
  assert.deepEqual(await worksInOf({ 'git-branches': { branch: 'agent-cart' } }, 'folder', { settings }), { place: 'branch', why: started })

  const why = '“Project’s folder” isn’t available because some of the project’s skills are left out.'
  assert.deepEqual(await worksInOf({ skills: { project: ['deploy'] } }, undefined, { settings }), { place: 'branch', why })
  await settings.set(PROFILES, [{ id: 'small', name: 'Small', options: { skills: { project: ['deploy'] } } }])
  assert.deepEqual(await worksInOf({ profiles: { profile: 'small' } }, undefined, { settings }), { place: 'branch', why })
  // No profile named: Default's.
  assert.deepEqual(await worksInOf({}, undefined, { settings }), { place: 'folder' })
  await settings.set(PROFILES, [{ id: DEFAULT_PROFILE, name: 'Default', options: { skills: { project: ['deploy'] } } }])
  assert.deepEqual(await worksInOf({}, undefined, { settings }), { place: 'branch', why })
  // The session's own pick goes before its profile's.
  assert.deepEqual(await worksInOf({ skills: { project: 'all' } }, undefined, { settings }), { place: 'folder' })
})

test('on a computer shared by a team there is nothing to pick: every session gets a branch of its own', async () => {
  assert.equal(await worksInOf({}, undefined, { settings: memorySettings(), caller: { login: 'ada', owner: true, first: true, owners: ['ada'] } }), undefined)
})
