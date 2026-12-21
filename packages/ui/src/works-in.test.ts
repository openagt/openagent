import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PICKED_PROFILE, PROFILES, WORKS_IN } from '@openagt/hooks'
import { memorySettings } from '@openagt/hooks/testing'
import { worksInOf } from './works-in.js'
import { asCaller } from './team/caller.js'

// Where a session a person starts from the dashboard on this computer works (#2963).

test("a session works in the project's folder until a person picks a branch of its own for the project; the pick holds for that project alone, and a pick for one session goes before it", async () => {
  const settings = memorySettings()
  assert.deepEqual(await worksInOf('shop', {}, undefined, settings), { place: 'folder' })
  await settings.set(WORKS_IN, { shop: 'branch' })
  assert.deepEqual(await worksInOf('shop', {}, undefined, settings), { place: 'branch' })
  assert.deepEqual(await worksInOf('blog', {}, undefined, settings), { place: 'folder' })
  assert.deepEqual(await worksInOf('shop', { 'git-branches': { worksIn: 'folder' } }, undefined, settings), { place: 'folder' })
})

test('a session takes a branch of its own when it publishes, starts from a branch, or leaves out some of the project’s skills', async () => {
  const settings = memorySettings()
  for (const publish of ['branch', 'pr', 'merge'] as const) assert.deepEqual(await worksInOf('shop', {}, publish, settings), { place: 'branch' }, publish)
  for (const publish of ['nothing', 'commit'] as const) assert.deepEqual(await worksInOf('shop', {}, publish, settings), { place: 'folder' }, publish)
  // Picked for the project, the folder holds whatever level is saved: the session starts at Off there.
  await settings.set(WORKS_IN, { shop: 'folder' })
  assert.deepEqual(await worksInOf('shop', {}, 'pr', settings), { place: 'folder' })
  assert.deepEqual(await worksInOf('shop', { 'git-branches': { base: 'develop' } }, undefined, settings), { place: 'branch' })

  const why = 'Leaving out some of the project’s skills takes a branch of its own.'
  assert.deepEqual(await worksInOf('shop', { skills: { project: ['deploy'] } }, undefined, settings), { place: 'branch', why })
  await settings.set(PROFILES, [{ id: 'small', name: 'Small', options: { skills: { project: ['deploy'] } } }])
  assert.deepEqual(await worksInOf('shop', { profiles: { profile: 'small' } }, undefined, settings), { place: 'branch', why })
  await settings.set(PICKED_PROFILE, 'small')
  assert.deepEqual(await worksInOf('shop', {}, undefined, settings), { place: 'branch', why })
  // The session's own pick goes before its profile's.
  assert.deepEqual(await worksInOf('shop', { skills: { project: 'all' } }, undefined, settings), { place: 'folder' })
})

test('on a machine shared by a team there is nothing to pick: every session gets a branch of its own', async () => {
  assert.equal(await asCaller({ login: 'ada', owner: true, first: true, owners: ['ada'] }, () => worksInOf('shop', {}, undefined, memorySettings())), undefined)
})
