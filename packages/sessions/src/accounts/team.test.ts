import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { fakePlugins } from '@openagt/plugins/testing'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callerEnv, type TeamCaller } from '@openagt/team'
import { accountsFor, accountsPath, addAccount, markLimited, notePlace, othersAccounts, readAccounts, shareAccount, shownAccounts } from './accounts.js'
import { accountRotation } from './rotation.js'
import { runCli } from './cli.js'
import { signIn } from './login.js'
import { testLogins } from './test-logins.js'
import type { AppContext } from '@openagt/ui/plugin'
import { listing } from './reads.js'
import { loginWiring, type LoginWiring } from './wiring.js'
import { addingNow, beginAdding } from './adding.js'
import { teammates } from './teammates.js'
import { forReaders, lasting, markOptions } from '../engine/records.js'

// The agent providers' accounts on a computer shared by a team (Team mode): each is its adder's, one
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

/** The computer's list: the owner's own login from before, an account Dani added, one Suleiman added. */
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
    // On a computer of one person, every account, as before.
    assert.deepEqual(names(), [
      ['This computer', undefined, undefined],
      ['Dani 2', undefined, undefined],
      ['Suleiman', undefined, undefined],
    ])
    shareAccount('This computer', true, DANI, path)
    // In the order their sessions try them: their own, then the shared ones.
    assert.deepEqual(names(SULEIMAN), [
      ['Suleiman', "@suleimansh's", true],
      ['This computer', "@nitedani's", false],
    ])
    assert.throws(() => shareAccount('This computer', false, SULEIMAN, path), /no account of yours named This computer/)
    shareAccount('This computer', false, DANI, path)
    assert.deepEqual(accountsFor(readAccounts(path), SULEIMAN).map(a => a.name), ['Suleiman'])
  }))

test("made an owner, a teammate has the computer's own accounts too: they change them, and their sessions take them after the ones they added", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    const made: TeamCaller = { login: 'suleimansh', owner: true, owners: ['nitedani', 'suleimansh'] }
    assert.deepEqual(accountsFor(readAccounts(path), made).map(a => a.name), ['Suleiman', 'This computer'])
    shareAccount('This computer', true, made, path)
    const member: TeamCaller = { login: 'jo-dev', owner: false, owners: made.owners }
    assert.deepEqual(shownAccounts(readAccounts(path), member).map(a => [a.name, a.of, a.mine]), [['This computer', "the owners'", false]])
    assert.throws(() => shareAccount('Dani 2', true, made, path), /no account of yours named Dani 2/)
  }))

test('a session takes only its person’s accounts and the shared ones', () =>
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
      const wiring = { ...loginWiring(fakePlugins(), asThem), logins: () => Promise.resolve([testLogins('claude'), testLogins('codex')]) }
      const code = await runCli(argv, { stdout: line => out.push(line), stderr: line => err.push(line), env: asThem, wiring })
      return { code, out, err }
    }
    const listed = JSON.parse((await run(['list'], SULEIMAN)).out[0]!) as { claude: { name: string }[] }
    assert.deepEqual(listed.claude.map(a => a.name), ['Suleiman'])
    const refused = await run(['remove', 'claude', 'Dani 2'], SULEIMAN)
    assert.deepEqual([refused.code, refused.err], [1, ['That Claude account is someone else’s: only they or an owner of the team can remove it.']])
    assert.equal((await run(['sign-out', 'claude'], SULEIMAN)).err[0], "That Claude account is @nitedani's: only they can change it.")
    const shared = await run(['share', 'claude', 'Suleiman', 'on'], SULEIMAN)
    assert.equal(shared.code, 0)
    assert.equal(readAccounts(accountsPath('claude', env)).find(a => a.name === 'Suleiman')?.shared, true)
    assert.deepEqual(
      (JSON.parse((await run(['list'], DANI)).out[0]!) as { claude: { name: string }[] }).claude.map(a => a.name),
      ['This computer', 'Dani 2', 'Suleiman'],
    )
  }))

test("an owner of the team sees every added account, the ones only others use apart, and removes any; the computer's own login is on neither list (#3467)", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    const others = (caller?: TeamCaller) => othersAccounts(readAccounts(path), caller).map(({ name, of }) => [name, of])
    assert.deepEqual(others(DANI), [['Suleiman', "@suleimansh's"]])
    assert.deepEqual([others(SULEIMAN), others()], [[], []])
    assert.equal(othersAccounts(readAccounts(path), DANI).some(account => 'login' in account), false)
    const asThem = { ...env, ...callerEnv(DANI) }
    const wiring = { ...loginWiring(fakePlugins(), asThem), logins: async () => [testLogins('claude')] }
    assert.equal(await runCli(['remove', 'claude', 'Suleiman'], { stdout: () => {}, stderr: assert.fail, env: asThem, wiring }), 0)
    assert.deepEqual(readAccounts(path).map(a => a.name), ['This computer', 'Dani 2'])
  }))

test('a teammate removed takes the accounts they added with them, a sign-in of theirs under way too; no one else’s (#3467)', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    shareAccount('Suleiman', true, SULEIMAN, path)
    addAccount('Suleiman C', 'sc', accountsPath('codex', env), new Date(), undefined, 'suleimansh')
    const forgotten: string[] = []
    const logins = ['claude', 'codex'].map(list => testLogins(list, { forget: async account => void forgotten.push(account.name) }))
    const wiringAs = (caller?: TeamCaller): LoginWiring => ({ ...loginWiring(fakePlugins(), { ...env, ...(caller ? callerEnv(caller) : {}) }), logins: async () => logins, startAdding: () => {}, isRunning: () => true })
    const theirs = teammates(() => wiringAs())
    const app = { plugins: fakePlugins() } as unknown as AppContext
    assert.deepEqual(await theirs.accounts('SuleimanSh', app), [{ service: 'Claude', name: 'Suleiman', shared: true }, { service: 'Codex', name: 'Suleiman C' }])
    assert.equal((await beginAdding(logins[0]!, 'Suleiman 2', wiringAs(SULEIMAN))).ok, true)
    assert.equal((await beginAdding(logins[1]!, 'Dani C', wiringAs(DANI))).ok, true)
    await theirs.removed('suleimansh', app)
    assert.deepEqual(forgotten, ['Suleiman', 'Suleiman C'])
    assert.deepEqual(readAccounts(path).map(a => a.name), ['This computer', 'Dani 2'])
    assert.deepEqual(logins.map(one => addingNow(one.list, wiringAs(DANI)).adding?.name), [undefined, 'Dani C'])
  }))

test("signing in to a teammate's account, not shared, says whose it is: the person's own list does not show it (#3445)", () =>
  inDir(async env => {
    seed(accountsPath('claude', env))
    const claude = testLogins('claude', { signIn: accounts => Promise.resolve({ ok: false, listed: accounts.find(account => account.name === 'Dani 2')! }) })
    const as = (caller: TeamCaller) => signIn(claude, 'Work', loginWiring(fakePlugins(), { ...env, ...callerEnv(caller) }))
    assert.equal(await as(SULEIMAN), "The Claude account you signed in to is already on this computer, among @nitedani's accounts.")
    assert.match((await as(DANI)) ?? '', /is already on the list, as Dani 2\./)
  }))

test("the account each teammate's sessions start on is theirs alone: said on their list, where it is one of it, and in its place there, as a session can be started on none picked (#3418)", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    shareAccount('This computer', true, DANI, path)
    shareAccount('Suleiman', true, SULEIMAN, path)
    const logins = testLogins('claude')
    for (const [caller, picked, first] of [[DANI, 'Dani 2', 'Dani 2'], [SULEIMAN, 'This computer', 'This computer'], [SULEIMAN, 'Dani 2', 'Suleiman']] as const) {
      const wiring = { ...loginWiring(fakePlugins(), { ...env, ...callerEnv(caller) }), logins: async () => [logins] }
      const said = (await listing(wiring, { claude: picked }))['claude'] as { name: string; picked?: true }[]
      assert.deepEqual(said.filter(a => a.picked).map(a => a.name), first === picked ? [picked] : [])
      assert.deepEqual(said.map(a => a.name), accountsFor(readAccounts(path), caller).map(a => a.name))
      assert.equal(accountRotation(logins, { path, caller, prefer: picked }).first(env)?.name, first)
    }
    assert.deepEqual(readAccounts(path).map(a => a.name), ['This computer', 'Dani 2', 'Suleiman'])
  }))

test("only an account's owner renames it, to a name no other account has", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    shareAccount('Suleiman', true, SULEIMAN, path)
    const logins = testLogins('claude')
    const run = async (caller: TeamCaller, ...args: string[]) => {
      const out: string[] = []
      const err: string[] = []
      const asThem = { ...env, ...callerEnv(caller) }
      const code = await runCli(args, { stdout: line => out.push(line), stderr: line => err.push(line), env: asThem, wiring: { ...loginWiring(fakePlugins(), asThem), logins: async () => [logins] } })
      return { code, out, err }
    }
    const refused = await run(DANI, 'rename', 'claude', 'Suleiman', 'Sul')
    assert.equal(refused.code, 1)
    assert.match(refused.err.join('\n'), /someone else/)
    assert.match((await run(SULEIMAN, 'rename', 'claude', 'Suleiman', 'dani 2')).err.join('\n'), /named dani 2 already/)
    const renamed = await run(SULEIMAN, 'rename', 'claude', 'Suleiman', ' Sul ')
    assert.equal(renamed.code, 0)
    assert.deepEqual(readAccounts(path).map(a => a.name), ['This computer', 'Dani 2', 'Sul'])
    assert.match((await run(DANI, 'rename', 'claude', 'Nobody', 'X')).err.join('\n'), /no claude account named Nobody/)
  }))

test('a session keeps whom it was started for on its record, and hands it to every step', () => {
  const mark = lasting({ startedFor: SULEIMAN, profile: 'default' })
  assert.deepEqual(mark.startedFor, SULEIMAN)
  assert.deepEqual(markOptions(mark).caller, SULEIMAN)
  assert.deepEqual(forReaders(mark).startedFor, SULEIMAN)
  // A mark that says something else there keeps nothing of it.
  assert.equal(lasting({ startedFor: { login: 'x' } }).startedFor, undefined)
})

test('a session started for a call on the git host tells the github step which thread called it, beside the account the call named: that account is the call\'s, not a pick', () => {
  const url = 'https://github.com/o/r/issues/2671'
  assert.deepEqual(markOptions(lasting({ startedFor: SULEIMAN, for: url, gitAccount: 'brillout-agent' })).github, { account: 'brillout-agent', calledOn: url })
  assert.deepEqual(markOptions(lasting({ gitAccount: 'brillout-agent' })).github, { account: 'brillout-agent' })
})

test('a session started for a teammate takes their accounts, then the shared ones; another teammate\'s own is not among them', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    seed(path)
    addAccount('Dani 3', 'd3', path, new Date(), undefined, 'nitedani')
    shareAccount('Dani 2', true, DANI, path)
    const names = (caller: TeamCaller) => accountsFor(readAccounts(path), caller).map(a => a.name)
    // Dani 2 is before Suleiman's on the list, but a teammate's shared account comes after the person's own.
    assert.deepEqual(names(SULEIMAN), ['Suleiman', 'Dani 2'])
    assert.deepEqual(names(DANI), ['This computer', 'Dani 2', 'Dani 3'], 'the owner\'s own login and theirs, Suleiman\'s unshared one left out')
  }))

test("a teammate's session takes a shared account only once each of its person's own is at its limit, whatever the list's order", () =>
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
    // One of a teammate's that resets first is still a teammate's.
    notePlace('Dani 2', [{ window: 'seven_day', percentUsed: 1, resetsAt: NOW + HOUR }], 'ultra', path)
    assert.deepEqual(accountsFor(readAccounts(path), SULEIMAN, NOW).map(a => a.name), ['Suleiman', 'Suleiman 2', 'Dani 2', 'This computer'])
    // The owner's session is the same: their own first, then what Suleiman shares.
    shareAccount('Suleiman', true, SULEIMAN, path)
    assert.deepEqual(accountsFor(readAccounts(path), DANI, NOW).map(a => a.name), ['Dani 2', 'This computer', 'Suleiman'])
  }))
