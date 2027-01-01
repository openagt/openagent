import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TeamCaller } from '@openagt/team'
import { asCaller } from './caller.js'
import { personPreferencesEnv, teamPreferencesStore } from './preferences.js'
import { registryPath } from '../registry.js'
import { onPerson } from '../dashboard-rpc/person.js'

// On a computer shared by a team, how the dashboard looks is each person's own, and the person at
// it is who signed in with GitHub.

const OWNER: TeamCaller = { login: 'suleimansh', owner: true, first: true, owners: ['suleimansh'] }
const ROM: TeamCaller = { login: 'brillout', name: 'Rom', id: 1005638, avatar: 'https://avatars.githubusercontent.com/u/1005638?v=4', owner: false, owners: ['suleimansh'] }

test('each person’s look is their own: the first owner keeps the computer’s, a teammate starts from the defaults', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'team-prefs-'))
  try {
    const env = { XDG_CONFIG_HOME: dir }
    const store = teamPreferencesStore(env)
    await asCaller(OWNER, () => store.patch({ theme: 'light' }))
    assert.deepEqual(await asCaller(ROM, () => store.read()), {})
    await asCaller(ROM, () => store.patch({ theme: 'dark' }))
    assert.equal((await asCaller(OWNER, () => store.read())).theme, 'light')
    assert.equal((await store.read()).theme, 'light', 'with no caller, the computer’s')
    assert.equal((await asCaller(ROM, () => store.read())).theme, 'dark')
    assert.equal((await asCaller({ ...ROM, owner: true, owners: ['suleimansh', 'brillout'] }, () => store.read())).theme, 'dark', 'made an owner, they keep their own look')
    assert.equal(JSON.parse(readFileSync(registryPath(personPreferencesEnv(env, 'BrillOut')), 'utf8')).preferences.theme, 'dark')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('each person has their own pins, and a deleted session goes from everyone’s', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'team-pins-'))
  try {
    const store = teamPreferencesStore({ XDG_CONFIG_HOME: dir })
    const pins = async (who: TeamCaller) => (await asCaller(who, () => store.read())).pinnedSessions
    // No teammate has a file yet.
    await asCaller(OWNER, () => store.unpinDeleted('gone'))
    await asCaller(OWNER, () => store.pin('a', true))
    await asCaller(OWNER, () => store.pin('gone', true))
    await asCaller(ROM, () => store.pin('gone', true))
    await asCaller(ROM, () => store.pin('b', true))
    assert.deepEqual([await pins(OWNER), await pins(ROM)], [['a', 'gone'], ['gone', 'b']])
    await asCaller(ROM, () => store.unpinDeleted('gone'))
    assert.deepEqual([await pins(OWNER), await pins(ROM)], [['a'], ['b']])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the person at the dashboard is who signed in, by GitHub’s name and picture', async () => {
  assert.deepEqual(await asCaller(ROM, () => onPerson()), {
    name: 'Rom',
    login: 'brillout',
    email: '1005638+brillout@users.noreply.github.com',
    avatar: 'https://avatars.githubusercontent.com/u/1005638?v=4',
    team: true,
  })
})
