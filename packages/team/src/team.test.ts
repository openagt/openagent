import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { anyOwner, inTurnFor, isAgentLogin, mayRemove, ownsIt, personOf, teamCallerOf, whoseIs, type TeamCaller } from './team.js'
import { ownersOf, readTeam, teammateOf, withRoleNow, type Team } from './team-file.js'

// A team with several owners: the first, who turned Team mode on, and each teammate made one.

const TEAM: Team = {
  on: true,
  owner: { login: 'suleimansh', id: 2 },
  members: [
    { login: 'brillout', added: '2026-12-01T00:00:00Z', owner: true, person: { login: 'brillout', id: 1, name: 'Rom' } },
    { login: 'ana', added: '2026-12-01T00:00:00Z', owner: true },
    { login: 'jo-dev', added: '2026-12-01T00:00:00Z' },
  ],
  sessions: [],
}
const OWNERS = ['suleimansh', 'brillout', 'ana']

test('the team file keeps who is an owner, and nothing but true makes one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'team-file-'))
  try {
    const path = join(dir, 'team.json')
    await writeFile(path, JSON.stringify(TEAM))
    assert.deepEqual(await readTeam(path), TEAM)
    await writeFile(path, JSON.stringify({ ...TEAM, members: [{ login: 'jo-dev', added: '2026-12-01T00:00:00Z', owner: 'yes' }] }))
    assert.deepEqual((await readTeam(path)).members, [{ login: 'jo-dev', added: '2026-12-01T00:00:00Z' }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a call or a session is for an owner, the first one or another, or for a member; each knows every owner, the first one first', () => {
  assert.deepEqual(ownersOf(TEAM).map(owner => owner.login), OWNERS)
  assert.deepEqual(teammateOf(TEAM, 'SuleimanSh'), { login: 'suleimansh', id: 2, owner: true, first: true, owners: OWNERS })
  assert.deepEqual(teammateOf(TEAM, 'brillout'), { login: 'brillout', name: 'Rom', id: 1, owner: true, owners: OWNERS })
  assert.deepEqual(teammateOf(TEAM, 'jo-dev'), { login: 'jo-dev', owner: false, owners: OWNERS })
  assert.equal(teammateOf(TEAM, 'stranger'), undefined)
  for (const login of ['suleimansh', 'brillout', 'jo-dev']) assert.deepEqual(teamCallerOf(JSON.parse(JSON.stringify(teammateOf(TEAM, login)))), teammateOf(TEAM, login))
})

test('a session that goes on has the role the team gives its person now, not the one on its record; who they are stays as recorded', () => {
  const rom = { login: 'brillout', name: 'Rom Brillout', id: 1 }
  assert.deepEqual(withRoleNow(TEAM, { ...rom, owner: false, owners: ['suleimansh'] }), { ...rom, owner: true, owners: OWNERS }, 'made an owner since')
  const member = { login: 'jo-dev', owner: false, owners: OWNERS }
  assert.deepEqual(withRoleNow(TEAM, { ...member, owner: true }), member, 'a member again')
  assert.deepEqual(withRoleNow(TEAM, { login: 'gone', owner: true, first: true, owners: ['gone'] }), { login: 'gone', owner: false, owners: OWNERS }, 'off the team')
  // Recorded before there were several owners: the first owner is told by the team.
  assert.deepEqual(withRoleNow(TEAM, teamCallerOf({ login: 'suleimansh', owner: true, teamOwner: 'suleimansh' })!), { login: 'suleimansh', owner: true, first: true, owners: OWNERS })
  const guest: TeamCaller = { login: 'passer-by', owner: false, owners: ['suleimansh'], guest: true }
  assert.equal(withRoleNow(TEAM, guest), guest)
  const recorded: TeamCaller = { ...rom, owner: true, owners: OWNERS }
  assert.equal(withRoleNow({ on: false, members: [], sessions: [] }, recorded), recorded, 'with Team mode off, as recorded')
})

test('a session recorded before there were several owners is still its person’s', () => {
  assert.deepEqual(teamCallerOf({ login: 'brillout', owner: false, teamOwner: 'suleimansh' }), { login: 'brillout', owner: false, owners: [] })
})

test('what has no owner is every owner’s, and no member’s', () => {
  assert.deepEqual(['suleimansh', 'brillout', 'jo-dev'].map(login => ownsIt(teammateOf(TEAM, login), {})), [true, true, false])
  assert.equal(whoseIs(teammateOf(TEAM, 'jo-dev')!, {}), "the owners'")
  assert.equal(whoseIs(teammateOf(TEAM, 'jo-dev')!, { owner: 'brillout' }), "@brillout's")
  assert.equal(whoseIs({ login: 'jo-dev', owner: false, owners: ['suleimansh'] }, {}), "@suleimansh's")
})

test('an owner’s sessions take what they added first; only the first owner’s have the computer’s own among theirs', () => {
  const things: { name: string; owner?: string; shared?: boolean }[] = [{ name: 'computer' }, { name: 'jo', owner: 'jo-dev' }, { name: 'jo shared', owner: 'jo-dev', shared: true }, { name: 'rom', owner: 'brillout' }, { name: 'sul', owner: 'suleimansh' }]
  const names = (caller: TeamCaller | undefined) => inTurnFor(caller, things, thing => thing).map(thing => thing.name)
  assert.deepEqual(names(teammateOf(TEAM, 'suleimansh')), ['computer', 'sul', 'jo shared'])
  assert.deepEqual(names(teammateOf(TEAM, 'brillout')), ['rom', 'computer', 'jo shared'])
  assert.deepEqual(names(teammateOf(TEAM, 'jo-dev')), ['jo', 'jo shared'])
  assert.deepEqual(names(undefined), things.map(thing => thing.name))
})

test('a refusal names every owner', () => {
  assert.deepEqual([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map(anyOwner), ['an owner', '@a', '@a or @b', '@a, @b or @c'])
})

test('a session’s log names a team’s person by their username, name and picture alone', () => {
  assert.deepEqual(personOf({ login: 'brillout', name: 'Rom', id: 1, owner: false, owners: ['suleimansh'] }), { login: 'brillout', name: 'Rom' })
})

test('an agent account ends in -agent, with a name before it', () => {
  for (const login of ['ann-agent', 'Ann-Agent', 'acme-bot-agent']) assert.equal(isAgentLogin(login), true, login)
  for (const login of ['ann', 'agent', '-agent', 'ann-agents', 'annagent', 'agent-ann']) assert.equal(isAgentLogin(login), false, login)
})

test('an account is taken off by whoever added it and by every owner of the team; a member takes off no one else’s', () => {
  const as = (login: string): TeamCaller => teammateOf(TEAM, login)!
  const may = (login: string, owned: { owner?: string; shared?: true }) => mayRemove(as(login), owned)
  assert.deepEqual([may('jo-dev', { owner: 'jo-dev' }), may('ana', { owner: 'jo-dev' }), may('suleimansh', { owner: 'brillout' })], [true, true, true])
  assert.deepEqual([may('jo-dev', { owner: 'ana' }), may('jo-dev', { owner: 'ana', shared: true }), may('jo-dev', {})], [false, false, false])
  assert.equal(mayRemove(undefined, {}), true, 'with no team, the computer’s one person')
})
