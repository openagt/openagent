import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TeamCaller } from '@openagt/team'
import { changeTeamPicks, forgetAccount, readTeamPicks, sessionsAccount } from './accounts.js'
import type { GithubAccounts } from './cli.js'
import { accountsFor, addedBy, adderOf, addingFor, calledAs, loginsFor, mayForget, othersFor, ownLoginsFor, peopleLogins, shareAs, teamLogin } from './team.js'

// OpenAgent's GitHub accounts on a computer shared by a team: each its adder's, one from before the
// team owner's; shared or not by its owner; each person's sessions on their own Default profile's.

const DANI: TeamCaller = { login: 'nitedani', owner: true, first: true, owners: ['nitedani'] }
const SULEIMAN: TeamCaller = { login: 'suleimansh', owner: false, owners: ['nitedani'] }
const LOGINS = ['dani-bot', 'suleiman-bot', 'old-bot']

function withPicks(body: (path: string) => void): () => void {
  return () => {
    const dir = mkdtempSync(join(tmpdir(), 'github-team-'))
    try {
      const path = join(dir, 'openagent-github.json')
      // `old-bot` was there before Team mode: the team owner's.
      writeFileSync(path, JSON.stringify({ forSessions: { 'github.com': 'old-bot' }, team: { owners: { 'dani-bot': 'nitedani', 'suleiman-bot': 'suleimansh' }, shared: [] } }))
      body(path)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

test('a person works as their accounts, then the shared ones; never another’s', withPicks(path => {
  assert.deepEqual(loginsFor(DANI, LOGINS, path), ['dani-bot', 'old-bot'])
  assert.deepEqual(loginsFor(SULEIMAN, LOGINS, path), ['suleiman-bot'])
  assert.throws(() => teamLogin(SULEIMAN, 'dani-bot', LOGINS, path), /@dani-bot is not your GitHub account on this computer/)
  shareAs(DANI, 'dani-bot', true, path)
  assert.deepEqual(loginsFor(SULEIMAN, LOGINS, path), ['suleiman-bot', 'dani-bot'])
  assert.equal(teamLogin(SULEIMAN, 'dani-bot', LOGINS, path), 'dani-bot')
  assert.throws(() => shareAs(SULEIMAN, 'dani-bot', false, path), /someone else’s/)
  assert.equal(mayForget(SULEIMAN, 'dani-bot', path), false)
  assert.equal(mayForget(DANI, 'old-bot', path), true)
}))

test('made an owner, a teammate works as the computer’s own accounts too, their sessions still on the one they added; one an owner added may be the computer’s', withPicks(path => {
  const made: TeamCaller = { login: 'suleimansh', owner: true, owners: ['nitedani', 'suleimansh'] }
  assert.deepEqual(loginsFor(made, ['old-bot', 'dani-bot', 'suleiman-bot'], path), ['suleiman-bot', 'old-bot'])
  assert.equal(teamLogin(made, undefined, ['old-bot', 'dani-bot', 'suleiman-bot'], path), 'suleiman-bot')
  assert.deepEqual(ownLoginsFor(made, ['old-bot', 'dani-bot', 'suleiman-bot'], path), ['suleiman-bot', 'old-bot'])
  assert.deepEqual([mayForget(made, 'old-bot', path), mayForget(made, 'dani-bot', path)], [true, true])
  writeFileSync(path, JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), forSessions: {} }))
  assert.equal(sessionsAccount([{ login: 'suleiman-bot', ok: true }], path), undefined)
  addingFor(made, path)
  assert.equal(sessionsAccount([{ login: 'suleiman-bot', ok: true }], path), 'suleiman-bot')
}))

test('a person’s own accounts are the ones they added, never one someone else shares with them; with no team, every one', withPicks(path => {
  shareAs(DANI, 'dani-bot', true, path)
  assert.deepEqual(ownLoginsFor(SULEIMAN, LOGINS, path), ['suleiman-bot'])
  assert.deepEqual(ownLoginsFor(DANI, LOGINS, path), ['dani-bot', 'old-bot'])
  assert.deepEqual(ownLoginsFor(undefined, LOGINS, path), LOGINS)
}))

test('each person’s sessions work as the account their Default profile names, while it is theirs or shared; with none named, as the first of theirs', withPicks(path => {
  assert.equal(teamLogin(SULEIMAN, undefined, LOGINS, path), 'suleiman-bot')
  shareAs(DANI, 'dani-bot', true, path)
  assert.equal(teamLogin(SULEIMAN, undefined, LOGINS, path), 'suleiman-bot', 'their own before a shared one')
  assert.equal(teamLogin(SULEIMAN, 'dani-bot', LOGINS, path), 'dani-bot')
  assert.throws(() => teamLogin(DANI, 'suleiman-bot', LOGINS, path), /not your GitHub account/)
}))

test('the list a person sees: theirs and the shared ones, whose, and their sessions’ one', withPicks(path => {
  const read = { accounts: LOGINS.map(login => ({ login, ok: true, forSessions: login === 'old-bot', avatar: '' })) } as unknown as GithubAccounts
  const seen = (caller?: TeamCaller) => accountsFor(read, caller, path).accounts.map(a => [a.login, a.of, a.mine, a.forSessions])
  assert.deepEqual(seen(SULEIMAN), [['suleiman-bot', "@suleimansh's", true, true]])
  assert.deepEqual(seen(DANI), [
    ['dani-bot', "@nitedani's", true, true],
    ['old-bot', "@nitedani's", true, false],
  ])
  assert.deepEqual(seen(), LOGINS.map(login => [login, undefined, undefined, login === 'old-bot']))
}))

test('an owner of the team sees each account on the computer, the ones only others use apart, and may remove every one; a member sees and removes only theirs (#3467)', withPicks(path => {
  const read = { accounts: LOGINS.map(login => ({ login, ok: true, forSessions: login === 'old-bot', avatar: '' })) } as unknown as GithubAccounts
  const others = (caller?: TeamCaller) => othersFor(read, caller, path).map(a => [a.login, a.of, a.mine, a.removable])
  assert.deepEqual(others(DANI), [['suleiman-bot', "@suleimansh's", false, true]])
  assert.deepEqual([others(SULEIMAN), others()], [[], []])
  shareAs(SULEIMAN, 'suleiman-bot', true, path)
  shareAs(DANI, 'dani-bot', true, path)
  // Shared, it is among the ones the owner's sessions may use.
  assert.deepEqual(others(DANI), [])
  const removable = (caller: TeamCaller) => accountsFor(read, caller, path).accounts.map(a => [a.login, a.mine, a.removable])
  assert.deepEqual(removable(DANI), [['dani-bot', true, true], ['old-bot', true, true], ['suleiman-bot', false, true]])
  assert.deepEqual(removable(SULEIMAN), [['suleiman-bot', true, true], ['dani-bot', false, undefined]])
  assert.deepEqual(addedBy('SuleimanSh', LOGINS, path), [{ login: 'suleiman-bot', shared: true }])
  // One from before Team mode is nobody's: it goes with no one.
  assert.deepEqual(addedBy('nitedani', LOGINS, path), [{ login: 'dani-bot', shared: true }])
}))

test('an account forgotten takes its team word with it; a login started for a person is theirs', withPicks(path => {
  shareAs(DANI, 'dani-bot', true, path)
  const root = mkdtempSync(join(tmpdir(), 'github-root-'))
  try {
    forgetAccount(root, 'dani-bot', path)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  const team = readTeamPicks(path)
  assert.deepEqual([team.owners['dani-bot'], team.shared], [undefined, []])
  addingFor(SULEIMAN, path)
  assert.equal(readTeamPicks(path).adding, 'suleimansh')
  addingFor(undefined, path)
  changeTeamPicks(({ adding: _done, ...rest }) => rest, path)
  assert.equal(readTeamPicks(path).adding, undefined)
}))

test('what has no person behind it works as no teammate’s own account: the owner’s, one from before, or a shared one', withPicks(path => {
  const forSessions = (...logins: string[]) => sessionsAccount(logins.map(login => ({ login, ok: true })), path)
  const unpick = (): void => writeFileSync(path, JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), forSessions: {} }))
  unpick()
  assert.equal(forSessions('suleiman-bot'), undefined)
  assert.equal(forSessions('suleiman-bot', 'old-bot'), 'old-bot')
  // The team owner's own, once it is told who that is.
  unpick()
  addingFor(SULEIMAN, path)
  assert.equal(forSessions('suleiman-bot', 'dani-bot'), 'dani-bot')
  // A teammate's while they share it, and no longer once they stop.
  unpick()
  shareAs(SULEIMAN, 'suleiman-bot', true, path)
  assert.equal(forSessions('suleiman-bot'), 'suleiman-bot')
  shareAs(SULEIMAN, 'suleiman-bot', false, path)
  assert.equal(forSessions('suleiman-bot'), undefined)
  // The owner's stays the one picked when they stop sharing it.
  assert.equal(forSessions('dani-bot'), 'dani-bot')
  shareAs(DANI, 'dani-bot', true, path)
  shareAs(DANI, 'dani-bot', false, path)
  assert.equal(forSessions('old-bot', 'dani-bot'), 'dani-bot')
}))

test('a session someone called for on GitHub works as the account their call named, on a team a teammate’s, else the agent account they added, their Default profile’s among several, else none, the project’s agent; someone on no team has none of their own', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-called-'))
  try {
    const root = join(dir, 'accounts')
    for (const login of ['nitedani-agent', 'brillout-agent', 'brillout-agent-2', 'shared-agent', 'left-agent']) {
      mkdirSync(join(root, login), { recursive: true })
      writeFileSync(join(root, login, 'hosts.yml'), 'github.com:\n')
    }
    const picks = join(dir, 'openagent-github.json')
    writeFileSync(picks, JSON.stringify({ forSessions: {}, team: { owners: { 'nitedani-agent': 'nitedani', 'brillout-agent': 'brillout', 'brillout-agent-2': 'brillout', 'shared-agent': 'nitedani', 'left-agent': 'gone' }, shared: ['shared-agent'] } }))
    const team = join(dir, 'openagent-team.json')
    const where = { team, root, picks, picked: async (caller: TeamCaller) => (caller.login.toLowerCase() === 'brillout' ? 'brillout-agent-2' : undefined) }
    // Team mode off: the session works as the account sessions use.
    assert.equal(await calledAs('brillout', where), undefined)
    assert.equal(await calledAs('brillout', { ...where, named: 'nitedani-agent' }), 'nitedani-agent', 'the account their call named')
    writeFileSync(team, JSON.stringify({ on: true, owner: { login: 'nitedani', id: 1 }, members: [{ login: 'brillout', added: '2026-12-01T00:00:00Z' }, { login: 'rom', added: '2026-12-01T00:00:00Z' }], sessions: [] }))
    assert.equal(await calledAs('Brillout', where), 'brillout-agent-2', 'the one their Default profile names')
    assert.equal(await calledAs('nitedani', where), 'nitedani-agent')
    assert.equal(await calledAs('brillout', { ...where, named: 'brillout-agent' }), 'brillout-agent', 'the one of theirs their call named')
    assert.equal(await calledAs('brillout', { ...where, named: 'nitedani-agent' }), 'nitedani-agent', "a teammate's named: theirs, in a session of the caller's")
    assert.equal(await calledAs('brillout', { ...where, named: 'left-agent' }), 'brillout-agent-2', 'one of someone no longer on the team: their own')
    assert.equal(await calledAs('rom', { ...where, named: 'shared-agent' }), 'shared-agent', 'with no account of their own, a teammate’s they named')
    // Rom is on the team with no account of his: naming none, one shared with the team is not his to answer as; the project's agent is.
    assert.equal(await calledAs('rom', where), undefined)
    // A collaborator on no team: the teammate's account they named, else the project's agent.
    assert.equal(await calledAs('passer-by', { ...where, named: 'brillout-agent' }), 'brillout-agent')
    assert.equal(await calledAs('passer-by', { ...where, named: 'left-agent' }), undefined)
    assert.equal(await calledAs('passer-by', where), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("whose work an agent's account started is: whoever's added it on the team; nobody for one from before Team mode or of someone gone; off a team, this computer's person, unnamed", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-adder-'))
  try {
    const picks = join(dir, 'openagent-github.json')
    writeFileSync(picks, JSON.stringify({ forSessions: {}, team: { owners: { 'brillout-agent': 'brillout', 'left-agent': 'gone' }, shared: [] } }))
    const team = join(dir, 'openagent-team.json')
    const where = { team, picks }
    assert.deepEqual(await adderOf('brillout-agent', where), {})
    writeFileSync(team, JSON.stringify({ on: true, owner: { login: 'suleimansh', id: 1 }, members: [{ login: 'brillout', added: '2026-12-01T00:00:00Z' }], sessions: [] }))
    assert.deepEqual(await adderOf('Brillout-Agent', where), { person: 'brillout' })
    assert.equal(await adderOf('left-agent', where), undefined)
    assert.equal(await adderOf('old-agent', where), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("this OpenAgent's people: on a team its owner and members, else the login of the person's own gh, read from its config; none when it is signed in as nobody", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-people-'))
  try {
    const team = join(dir, 'openagent-team.json')
    const asked: { args: string[]; env?: NodeJS.ProcessEnv }[] = []
    const gh = (login: string) => async (args: string[], _cwd: string, env?: NodeJS.ProcessEnv) => (asked.push({ args, ...(env ? { env } : {}) }), login)
    assert.deepEqual(await peopleLogins({ team, gh: gh('suleimansh\n') }), ['suleimansh'])
    assert.deepEqual(asked[0], { args: ['config', 'get', '-h', 'github.com', 'user'], env: { GH_CONFIG_DIR: '' } }, "the person's own gh, never one of OpenAgent's accounts, and no call to GitHub")
    assert.deepEqual(await peopleLogins({ team, gh: gh('') }), [])
    assert.deepEqual(await peopleLogins({ team, gh: async () => { throw new Error('gh: not found') } }), [])
    writeFileSync(team, JSON.stringify({ on: true, owner: { login: 'nitedani', id: 1 }, members: [{ login: 'brillout', added: '2026-12-01T00:00:00Z', person: { login: 'Brillout', id: 2 } }, { login: 'rom', added: '2026-12-01T00:00:00Z' }], sessions: [] }))
    assert.deepEqual(await peopleLogins({ team, gh: gh('suleimansh') }), ['nitedani', 'Brillout', 'rom'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
