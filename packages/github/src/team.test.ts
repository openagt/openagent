import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROFILES, settingsAs, type TeamCaller } from '@openagt/hooks'
import { memorySettings } from '@openagt/hooks/testing'
import { changeTeamPicks, forgetAccount, readTeamPicks, runsAccount } from './accounts.js'
import type { GithubAccounts } from './cli.js'
import { accountsFor, addingFor, agentsOf, calledAs, defaultLogin, loginsFor, mayForget, ownLoginsFor, peopleLogins, shareAs, teamLogin } from './team.js'

// OpenAgent's GitHub accounts on a machine shared by a team: each its adder's, one from before the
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
      writeFileSync(path, JSON.stringify({ runs: { 'github.com': 'old-bot' }, team: { owners: { 'dani-bot': 'nitedani', 'suleiman-bot': 'suleimansh' }, shared: [] } }))
      body(path)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

test('a person works as their accounts, then the shared ones; never another’s', withPicks(path => {
  assert.deepEqual(loginsFor(DANI, LOGINS, path), ['dani-bot', 'old-bot'])
  assert.deepEqual(loginsFor(SULEIMAN, LOGINS, path), ['suleiman-bot'])
  assert.throws(() => teamLogin(SULEIMAN, 'dani-bot', LOGINS, path), /@dani-bot is not your GitHub account here/)
  shareAs(DANI, 'dani-bot', true, path)
  assert.deepEqual(loginsFor(SULEIMAN, LOGINS, path), ['suleiman-bot', 'dani-bot'])
  assert.equal(teamLogin(SULEIMAN, 'dani-bot', LOGINS, path), 'dani-bot')
  assert.throws(() => shareAs(SULEIMAN, 'dani-bot', false, path), /someone else’s/)
  assert.equal(mayForget(SULEIMAN, 'dani-bot', path), false)
  assert.equal(mayForget(DANI, 'old-bot', path), true)
}))

test('made an owner, a teammate works as the computer’s own accounts too, their runs still on the one they added; one an owner added may be the computer’s', withPicks(path => {
  const made: TeamCaller = { login: 'suleimansh', owner: true, owners: ['nitedani', 'suleimansh'] }
  assert.deepEqual(loginsFor(made, ['old-bot', 'dani-bot', 'suleiman-bot'], path), ['suleiman-bot', 'old-bot'])
  assert.equal(teamLogin(made, undefined, ['old-bot', 'dani-bot', 'suleiman-bot'], path), 'suleiman-bot')
  assert.deepEqual(ownLoginsFor(made, ['old-bot', 'dani-bot', 'suleiman-bot'], path), ['suleiman-bot', 'old-bot'])
  assert.deepEqual([mayForget(made, 'old-bot', path), mayForget(made, 'dani-bot', path)], [true, false])
  writeFileSync(path, JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), runs: {} }))
  assert.equal(runsAccount([{ login: 'suleiman-bot', ok: true }], path), undefined)
  addingFor(made, path)
  assert.equal(runsAccount([{ login: 'suleiman-bot', ok: true }], path), 'suleiman-bot')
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

test('the account the Default profile names is each person’s own', async () => {
  const settings = memorySettings()
  assert.equal(await defaultLogin(settings), undefined)
  await settings.set(PROFILES, [{ id: 'default', name: 'Default', options: { github: { account: 'dani-bot' } } }])
  await settingsAs(settings, SULEIMAN).set(PROFILES, [{ id: 'default', name: 'Default', options: { github: { account: 'suleiman-bot' } } }])
  assert.equal(await defaultLogin(settings), 'dani-bot')
  assert.equal(await defaultLogin(settings, SULEIMAN), 'suleiman-bot')
})

test('the list a person sees: theirs and the shared ones, whose, and their runs’ one', withPicks(path => {
  const read = { accounts: LOGINS.map(login => ({ login, ok: true, runs: login === 'old-bot', avatar: '' })) } as unknown as GithubAccounts
  const seen = (caller?: TeamCaller) => accountsFor(read, caller, path).accounts.map(a => [a.login, a.of, a.mine, a.runs])
  assert.deepEqual(seen(SULEIMAN), [['suleiman-bot', "@suleimansh's", true, true]])
  assert.deepEqual(seen(DANI), [
    ['dani-bot', "@nitedani's", true, true],
    ['old-bot', "@nitedani's", true, false],
  ])
  assert.deepEqual(seen(), LOGINS.map(login => [login, undefined, undefined, login === 'old-bot']))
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
  const runs = (...logins: string[]) => runsAccount(logins.map(login => ({ login, ok: true })), path)
  const unpick = (): void => writeFileSync(path, JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), runs: {} }))
  unpick()
  assert.equal(runs('suleiman-bot'), undefined)
  assert.equal(runs('suleiman-bot', 'old-bot'), 'old-bot')
  // The team owner's own, once it is told who that is.
  unpick()
  addingFor(SULEIMAN, path)
  assert.equal(runs('suleiman-bot', 'dani-bot'), 'dani-bot')
  // A teammate's while they share it, and no longer once they stop.
  unpick()
  shareAs(SULEIMAN, 'suleiman-bot', true, path)
  assert.equal(runs('suleiman-bot'), 'suleiman-bot')
  shareAs(SULEIMAN, 'suleiman-bot', false, path)
  assert.equal(runs('suleiman-bot'), undefined)
  // The owner's stays the one picked when they stop sharing it.
  assert.equal(runs('dani-bot'), 'dani-bot')
  shareAs(DANI, 'dani-bot', true, path)
  shareAs(DANI, 'dani-bot', false, path)
  assert.equal(runs('old-bot', 'dani-bot'), 'dani-bot')
}))

test('a run someone called for on GitHub works as the account their call named, on a team a teammate’s, else the agent account they added, their Default profile’s among several, else none, the project’s agent; someone on no team has none of their own', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-called-'))
  try {
    const root = join(dir, 'accounts')
    for (const login of ['nitedani-agent', 'brillout-agent', 'brillout-agent-2', 'shared-agent', 'left-agent']) {
      mkdirSync(join(root, login), { recursive: true })
      writeFileSync(join(root, login, 'hosts.yml'), 'github.com:\n')
    }
    const picks = join(dir, 'openagent-github.json')
    writeFileSync(picks, JSON.stringify({ runs: {}, team: { owners: { 'nitedani-agent': 'nitedani', 'brillout-agent': 'brillout', 'brillout-agent-2': 'brillout', 'shared-agent': 'nitedani', 'left-agent': 'gone' }, shared: ['shared-agent'] } }))
    const team = join(dir, 'openagent-team.json')
    const where = { team, root, picks, picked: async (caller: TeamCaller) => (caller.login.toLowerCase() === 'brillout' ? 'brillout-agent-2' : undefined) }
    // Team mode off: the run works as the account runs use.
    assert.equal(await calledAs('brillout', where), undefined)
    assert.equal(await calledAs('brillout', { ...where, named: 'nitedani-agent' }), 'nitedani-agent', 'the account their call named')
    writeFileSync(team, JSON.stringify({ on: true, owner: { login: 'nitedani', id: 1 }, members: [{ login: 'brillout', added: '2026-12-01T00:00:00Z' }, { login: 'rom', added: '2026-12-01T00:00:00Z' }], sessions: [] }))
    assert.equal(await calledAs('Brillout', where), 'brillout-agent-2', 'the one their Default profile names')
    assert.equal(await calledAs('nitedani', where), 'nitedani-agent')
    assert.equal(await calledAs('brillout', { ...where, named: 'brillout-agent' }), 'brillout-agent', 'the one of theirs their call named')
    assert.equal(await calledAs('brillout', { ...where, named: 'nitedani-agent' }), 'nitedani-agent', "a teammate's named: theirs, in a run of the caller's")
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

test("whose agent an account of OpenAgent's is: on a team whoever added it, one from before Team mode its only owner's; none for a shared one, a person's own and one that is not OpenAgent's; with no team, this computer's person's", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-agents-'))
  try {
    const root = join(dir, 'accounts')
    for (const login of ['brillout-agent', 'shared-agent', 'old-agent', 'rom']) {
      mkdirSync(join(root, login), { recursive: true })
      writeFileSync(join(root, login, 'hosts.yml'), 'github.com:\n')
    }
    const picks = join(dir, 'openagent-github.json')
    writeFileSync(picks, JSON.stringify({ runs: {}, team: { owners: { 'brillout-agent': 'brillout', 'shared-agent': 'nitedani', rom: 'rom' }, shared: ['shared-agent'] } }))
    const team = join(dir, 'openagent-team.json')
    const where = { team, root, picks, gh: async () => 'suleimansh\n' }
    const whose = async (): Promise<(string | undefined)[]> => ['Brillout-Agent', 'shared-agent', 'old-agent', 'rom', 'stranger-agent'].map(await agentsOf(where))
    assert.deepEqual(await whose(), ['suleimansh', 'suleimansh', 'suleimansh', 'suleimansh', undefined])
    const member = { login: 'brillout', added: '2026-12-01T00:00:00Z' }
    const others = [{ login: 'rom', added: '2026-12-01T00:00:00Z' }]
    writeFileSync(team, JSON.stringify({ on: true, owner: { login: 'nitedani', id: 1 }, members: [member, ...others], sessions: [] }))
    assert.deepEqual(await whose(), ['brillout', undefined, 'nitedani', undefined, undefined])
    // A second owner: the account from before Team mode works for both.
    writeFileSync(team, JSON.stringify({ on: true, owner: { login: 'nitedani', id: 1 }, members: [{ ...member, owner: true }, ...others], sessions: [] }))
    assert.deepEqual(await whose(), ['brillout', undefined, undefined, undefined, undefined])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
