import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callerEnv, type TeamCaller } from '@openagt/hooks'
import { accountsFor, accountsOfRun, chooseFirst, accountsPath, addAccount, markLimited, readAccounts, shareAccount, shownAccounts } from './accounts.js'
import { accountRotation } from './rotation.js'
import { runCli } from './cli.js'
import { testLogins } from './test-logins.js'
import { loginWiring } from './wiring.js'
import { forReaders, lasting, markOptions } from '../engine/records.js'

// The coding agents' accounts on a machine shared by a team (Team mode): each is its adder's, one
// from before Team mode the team owner's, and its owner shares it or not. A person sees, changes
// and runs on theirs and the shared ones.

const DANI: TeamCaller = { login: 'nitedani', owner: true, first: true, owners: ['nitedani'] }
const SULEIMAN: TeamCaller = { login: 'suleimansh', owner: false, owners: ['nitedani'] }
const NOW = Date.parse('2026-12-10T15:00:00.000Z')
const HOUR = 60 * 60_000

async function inDir(body: (env: NodeJS.ProcessEnv) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'accounts-team-'))
  try {
    await body({ HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_STATE_HOME: join(dir, 'state') })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The machine's list: the owner's own login from before, an account Dani added, one Suleiman added. */
function seed(path: string): void {
  addAccount('Dani 2', 'd2', path, new Date(), undefined, 'nitedani')
  addAccount('Suleiman', 's', path, new Date(), undefined, 'suleimansh')
}

test('a person sees their accounts and the shared ones, each saying whose; the owner sees what was there before', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    const names = (caller?: TeamCaller) => shownAccounts(readAccounts(path), caller).map(a => [a.name, a.of, a.mine])
    assert.deepEqual(names(DANI), [
      ['This computer', "@nitedani's", true],
      ['Dani 2', "@nitedani's", true],
    ])
    assert.deepEqual(names(SULEIMAN), [['Suleiman', "@suleimansh's", true]])
    // On a machine of one person, every account, as before.
    assert.deepEqual(names(), [
      ['This computer', undefined, undefined],
      ['Dani 2', undefined, undefined],
      ['Suleiman', undefined, undefined],
    ])
    shareAccount('This computer', true, DANI, path)
    // In the order their runs try them: their own, then the shared ones.
    assert.deepEqual(names(SULEIMAN), [
      ['Suleiman', "@suleimansh's", true],
      ['This computer', "@nitedani's", false],
    ])
    assert.throws(() => shareAccount('This computer', false, SULEIMAN, path), /no account of yours named This computer/)
    shareAccount('This computer', false, DANI, path)
    assert.deepEqual(accountsFor(readAccounts(path), SULEIMAN).map(a => a.name), ['Suleiman'])
  }))

test("made an owner, a teammate has the computer's own accounts too: they change them, and their runs take them after the ones they added", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    const made: TeamCaller = { login: 'suleimansh', owner: true, owners: ['nitedani', 'suleimansh'] }
    assert.deepEqual(accountsOfRun(path, made).map(a => a.name), ['Suleiman', 'This computer'])
    shareAccount('This computer', true, made, path)
    const member: TeamCaller = { login: 'jo-dev', owner: false, owners: made.owners }
    assert.deepEqual(shownAccounts(readAccounts(path), member).map(a => [a.name, a.of, a.mine]), [['This computer', "the owners'", false]])
    assert.throws(() => shareAccount('Dani 2', true, made, path), /no account of yours named Dani 2/)
  }))

test('a run takes only its person’s accounts and the shared ones', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    const claude = testLogins('claude')
    assert.equal(accountRotation(claude, { path, caller: SULEIMAN }).first(env)?.name, 'Suleiman')
    assert.equal(accountRotation(claude, { path, caller: DANI }).first(env)?.name, 'This computer')
    // Asked to start on someone else’s, it starts on its own.
    assert.equal(accountRotation(claude, { path, caller: SULEIMAN, prefer: 'Dani 2' }).first(env)?.name, 'Suleiman')
  }))

test('the command, run for a person, lists theirs and changes only theirs', () =>
  inDir(async env => {
    seed(accountsPath('claude', env))
    const run = async (argv: string[], caller: TeamCaller) => {
      const out: string[] = []
      const err: string[] = []
      const asThem = { ...env, ...callerEnv(caller) }
      const wiring = { ...loginWiring(asThem), logins: () => Promise.resolve([testLogins('claude'), testLogins('codex')]) }
      const code = await runCli(argv, { stdout: line => out.push(line), stderr: line => err.push(line), env: asThem, wiring })
      return { code, out, err }
    }
    const listed = JSON.parse((await run(['list'], SULEIMAN)).out[0]!) as { claude: { name: string }[] }
    assert.deepEqual(listed.claude.map(a => a.name), ['Suleiman'])
    const refused = await run(['remove', 'claude', 'Dani 2'], SULEIMAN)
    assert.deepEqual([refused.code, refused.err], [1, ['That claude account is someone else’s: only they change it.']])
    assert.equal((await run(['logout', 'claude'], SULEIMAN)).err[0], "That claude account is @nitedani's: only they change it.")
    const shared = await run(['share', 'claude', 'Suleiman', 'on'], SULEIMAN)
    assert.equal(shared.code, 0)
    assert.equal(readAccounts(accountsPath('claude', env)).find(a => a.name === 'Suleiman')?.shared, true)
    assert.deepEqual(
      (JSON.parse((await run(['list'], DANI)).out[0]!) as { claude: { name: string }[] }).claude.map(a => a.name),
      ['This computer', 'Dani 2', 'Suleiman'],
    )
  }))

test("teammates' preferred accounts survive fresh reads without reordering the shared list", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    shareAccount('This computer', true, DANI, path)
    shareAccount('Suleiman', true, SULEIMAN, path)
    const logins = testLogins('claude')
    const run = async (caller: TeamCaller, ...args: string[]) => {
      const out: string[] = []
      const asThem = { ...env, ...callerEnv(caller) }
      const code = await runCli(args, { stdout: line => out.push(line), stderr: () => {}, env: asThem, wiring: { ...loginWiring(asThem), logins: async () => [logins] } })
      return { code, out }
    }
    assert.equal((await run(SULEIMAN, 'use-first', 'claude', 'Suleiman')).code, 0)
    assert.equal((await run(DANI, 'use-first', 'claude', 'Dani 2')).code, 0)
    assert.equal((await run(SULEIMAN, 'use-first', 'claude', 'Dani 2')).code, 1, 'a private account is unavailable')
    for (const [caller, first] of [[DANI, 'Dani 2'], [SULEIMAN, 'Suleiman']] as const) {
      const { out } = await run(caller, 'list')
      assert.equal(JSON.parse(out[0]!).claude[0].name, first)
      assert.equal(accountRotation(logins, { path, caller }).first(env)?.name, first)
    }
    assert.deepEqual(readAccounts(path).map(a => a.name), ['This computer', 'Dani 2', 'Suleiman'])
  }))

test("a renamed account keeps its place first for whoever put it there; only its owner renames it, to a name no other account has", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    shareAccount('Suleiman', true, SULEIMAN, path)
    const logins = testLogins('claude')
    const run = async (caller: TeamCaller, ...args: string[]) => {
      const out: string[] = []
      const err: string[] = []
      const asThem = { ...env, ...callerEnv(caller) }
      const code = await runCli(args, { stdout: line => out.push(line), stderr: line => err.push(line), env: asThem, wiring: { ...loginWiring(asThem), logins: async () => [logins] } })
      return { code, out, err }
    }
    assert.equal((await run(DANI, 'use-first', 'claude', 'Suleiman')).code, 0)
    const refused = await run(DANI, 'rename', 'claude', 'Suleiman', 'Sul')
    assert.equal(refused.code, 1)
    assert.match(refused.err.join('\n'), /someone else/)
    assert.match((await run(SULEIMAN, 'rename', 'claude', 'Suleiman', 'dani 2')).err.join('\n'), /named dani 2 already/)
    const renamed = await run(SULEIMAN, 'rename', 'claude', 'Suleiman', ' Sul ')
    assert.equal(renamed.code, 0)
    assert.deepEqual(readAccounts(path).map(a => a.name), ['This computer', 'Dani 2', 'Sul'])
    assert.equal(JSON.parse((await run(DANI, 'list')).out[0]!).claude[0].name, 'Sul', 'first for Dani still, under its new name')
    assert.match((await run(DANI, 'rename', 'claude', 'Nobody', 'X')).err.join('\n'), /no claude account named Nobody/)
  }))

test('a run keeps whom it was started for on its record, and hands it to every step', () => {
  const mark = lasting({ startedFor: SULEIMAN, profile: 'default' })
  assert.deepEqual(mark.startedFor, SULEIMAN)
  assert.deepEqual(markOptions(mark).caller, SULEIMAN)
  assert.deepEqual(forReaders(mark).startedFor, SULEIMAN)
  // A mark that says something else there keeps nothing of it.
  assert.equal(lasting({ startedFor: { login: 'x' } }).startedFor, undefined)
})

test('a run started for a call on the git host tells the github step which thread called it, beside the account the call named: that account is the call\'s, not a pick', () => {
  const url = 'https://github.com/o/r/issues/2671'
  assert.deepEqual(markOptions(lasting({ startedFor: SULEIMAN, for: url, gitAccount: 'brillout-agent' })).github, { account: 'brillout-agent', calledOn: url })
  assert.deepEqual(markOptions(lasting({ gitAccount: 'brillout-agent' })).github, { account: 'brillout-agent' })
})

test('a run started for a teammate takes their accounts, then the shared ones, the one they put first at the front; another teammate\'s own is not among them', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    addAccount('Dani 3', 'd3', path, new Date(), undefined, 'nitedani')
    shareAccount('Dani 2', true, DANI, path)
    const names = (caller: TeamCaller) => accountsOfRun(path, caller).map(a => a.name)
    // Dani 2 is before Suleiman's on the list, but a teammate's shared account comes after the person's own.
    assert.deepEqual(names(SULEIMAN), ['Suleiman', 'Dani 2'])
    chooseFirst('Dani 2', path, SULEIMAN)
    assert.deepEqual(names(SULEIMAN), ['Dani 2', 'Suleiman'], 'the one they put first goes first, shared or not')
    assert.deepEqual(names(DANI), ['This computer', 'Dani 2', 'Dani 3'], 'the owner\'s own login and theirs, Suleiman\'s unshared one left out')
  }))

test("a teammate's run takes a shared account only once each of its person's own is at its limit, whatever the list's order", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    addAccount('Suleiman 2', 's2', path, new Date(), undefined, 'suleimansh')
    shareAccount('This computer', true, DANI, path)
    shareAccount('Dani 2', true, DANI, path)
    const claude = testLogins('claude')
    const first = () => accountRotation(claude, { path, caller: SULEIMAN, now: () => NOW }).first(env)?.name
    assert.equal(first(), 'Suleiman')
    markLimited('Suleiman', NOW + HOUR, NOW, path)
    assert.equal(first(), 'Suleiman 2')
    markLimited('Suleiman 2', NOW + HOUR, NOW, path)
    assert.equal(first(), 'This computer')
    // The owner's run is the same: their own first, then what Suleiman shares.
    shareAccount('Suleiman', true, SULEIMAN, path)
    assert.deepEqual(accountsOfRun(path, DANI).map(a => a.name), ['This computer', 'Dani 2', 'Suleiman'])
  }))
