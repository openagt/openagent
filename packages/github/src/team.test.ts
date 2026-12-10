import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TeamCaller } from '@openagt/hooks'
import { changeTeamPicks, forgetAccount, readTeamPicks, runsAccount, useForRuns } from './accounts.js'
import type { GithubAccounts } from './cli.js'
import { accountsFor, addingFor, calledAs, loginsFor, mayForget, ownLoginsFor, peopleLogins, runsLoginFor, shareAs, teamLogin, useForRunsAs } from './team.js'

// OpenAgent's GitHub accounts on a machine shared by a team: each its adder's, one from before the
// team owner's; shared or not by its owner; each person's runs on their own pick.

const DANI: TeamCaller = { login: 'nitedani', owner: true, teamOwner: 'nitedani' }
const SULEIMAN: TeamCaller = { login: 'suleimansh', owner: false, teamOwner: 'nitedani' }
const LOGINS = ['dani-bot', 'suleiman-bot', 'old-bot']

function withPicks(body: (path: string) => void): () => void {
  return () => {
    const dir = mkdtempSync(join(tmpdir(), 'github-team-'))
    try {
      const path = join(dir, 'openagent-github.json')
      // `old-bot` was there before Team mode: the team owner's.
      writeFileSync(path, JSON.stringify({ runs: { 'github.com': 'old-bot' }, team: { owners: { 'dani-bot': 'nitedani', 'suleiman-bot': 'suleimansh' }, shared: [], runsFor: {} } }))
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

test('a person’s own accounts are the ones they added, never one someone else shares with them; with no team, every one', withPicks(path => {
  shareAs(DANI, 'dani-bot', true, path)
  assert.deepEqual(ownLoginsFor(SULEIMAN, LOGINS, path), ['suleiman-bot'])
  assert.deepEqual(ownLoginsFor(DANI, LOGINS, path), ['dani-bot', 'old-bot'])
  assert.deepEqual(ownLoginsFor(undefined, LOGINS, path), LOGINS)
}))

test('each person picks the account their runs use; the machine’s own pick is untouched', withPicks(path => {
  assert.equal(runsLoginFor(SULEIMAN, LOGINS, path), 'suleiman-bot')
  shareAs(DANI, 'dani-bot', true, path)
  useForRunsAs(SULEIMAN, 'dani-bot', LOGINS, path)
  assert.equal(runsLoginFor(SULEIMAN, LOGINS, path), 'dani-bot')
  assert.equal(runsLoginFor(DANI, LOGINS, path), 'dani-bot')
  assert.throws(() => useForRunsAs(DANI, 'suleiman-bot', LOGINS, path), /not your GitHub account/)
  // Stopped sharing, it is no longer theirs to run as: their own takes over.
  shareAs(DANI, 'dani-bot', false, path)
  assert.equal(runsLoginFor(SULEIMAN, LOGINS, path), 'suleiman-bot')
  // The pick every runner of one person uses, and the team's word, live side by side in the file.
  useForRuns('dani-bot', LOGINS.map(login => ({ login, ok: true })), path)
  const file = JSON.parse(readFileSync(path, 'utf8')) as { runs: Record<string, string>; team: { runsFor: Record<string, string> } }
  assert.deepEqual([file.runs['github.com'], file.team.runsFor['suleimansh']], ['dani-bot', 'dani-bot'])
}))

test('the list a person sees: theirs and the shared ones, whose, and their runs’ one', withPicks(path => {
  const read = { accounts: LOGINS.map(login => ({ login, ok: true, runs: login === 'old-bot', avatar: '' })) } as unknown as GithubAccounts
  const seen = (caller?: TeamCaller) => accountsFor(read, caller, path).accounts.map(a => [a.login, a.of, a.mine, a.runs])
  assert.deepEqual(seen(SULEIMAN), [['suleiman-bot', 'suleimansh', true, true]])
  assert.deepEqual(seen(DANI), [
    ['dani-bot', 'nitedani', true, true],
    ['old-bot', 'nitedani', true, false],
  ])
  assert.deepEqual(seen(), LOGINS.map(login => [login, undefined, undefined, login === 'old-bot']))
}))

test('an account forgotten takes its team word with it; a login started for a person is theirs', withPicks(path => {
  shareAs(DANI, 'dani-bot', true, path)
  useForRunsAs(SULEIMAN, 'dani-bot', LOGINS, path)
  const root = mkdtempSync(join(tmpdir(), 'github-root-'))
  try {
    forgetAccount(root, 'dani-bot', path)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  const team = readTeamPicks(path)
  assert.deepEqual([team.owners['dani-bot'], team.shared, team.runsFor['suleimansh']], [undefined, [], undefined])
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

test('a run someone called for on GitHub works as the account their call named, on a team a teammate’s, else the agent account they added, their runs’ pick among several; someone on no team, or with no account of their own who named none, gets why; off with none named, none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-called-'))
  try {
    const root = join(dir, 'accounts')
    for (const login of ['nitedani-agent', 'brillout-agent', 'brillout-agent-2', 'shared-agent', 'left-agent']) {
      mkdirSync(join(root, login), { recursive: true })
      writeFileSync(join(root, login, 'hosts.yml'), 'github.com:\n')
    }
    const picks = join(dir, 'openagent-github.json')
    writeFileSync(picks, JSON.stringify({ runs: {}, team: { owners: { 'nitedani-agent': 'nitedani', 'brillout-agent': 'brillout', 'brillout-agent-2': 'brillout', 'shared-agent': 'nitedani', 'left-agent': 'gone' }, shared: ['shared-agent'], runsFor: { brillout: 'brillout-agent-2' } } }))
    const team = join(dir, 'openagent-team.json')
    const where = { team, root, picks }
    // Team mode off: the run works as the account runs use.
    assert.equal(await calledAs('brillout', where), undefined)
    assert.deepEqual(await calledAs('brillout', { ...where, named: 'nitedani-agent' }), { ok: true, login: 'nitedani-agent' }, 'the account their call named')
    writeFileSync(team, JSON.stringify({ on: true, owner: { login: 'nitedani', id: 1 }, members: [{ login: 'brillout', added: '2026-12-01T00:00:00Z' }, { login: 'rom', added: '2026-12-01T00:00:00Z' }], sessions: [] }))
    assert.deepEqual(await calledAs('Brillout', where), { ok: true, login: 'brillout-agent-2' }, 'the one picked for their runs')
    assert.deepEqual(await calledAs('nitedani', where), { ok: true, login: 'nitedani-agent' })
    assert.deepEqual(await calledAs('brillout', { ...where, named: 'brillout-agent' }), { ok: true, login: 'brillout-agent' }, 'the one of theirs their call named')
    assert.deepEqual(await calledAs('brillout', { ...where, named: 'nitedani-agent' }), { ok: true, login: 'nitedani-agent', for: 'nitedani' }, "a teammate's named: theirs, a run of theirs (#2671)")
    assert.deepEqual(await calledAs('brillout', { ...where, named: 'left-agent' }), { ok: true, login: 'brillout-agent-2' }, "one of someone no longer on the team: their own")
    assert.deepEqual(await calledAs('rom', { ...where, named: 'shared-agent' }), { ok: true, login: 'shared-agent', for: 'nitedani' }, 'with no account of their own, a teammate’s they named')
    // Rom is on the team with no account of his: naming none, one shared with the team is not his to answer as.
    const rom = await calledAs('rom', where)
    assert.equal(rom?.ok, false)
    assert.match(rom && !rom.ok ? rom.why : '', /@rom has no GitHub account for their agents on this OpenAgent: no run was started\. Add one in Settings › Accounts/)
    const stranger = await calledAs('passer-by', where)
    assert.match(stranger && !stranger.ok ? stranger.why : '', /@passer-by is not on the team of this OpenAgent/)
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
