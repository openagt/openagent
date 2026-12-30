import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentAccount } from '@openagt/agent-driver'
import { addAccount, accountsPath, hasAddedAccount, freesIn, markLimited, oneAccount, OWN_NAME, pickAccount, readAccounts, removeAccount, renameAccount, shownAccounts } from './accounts.js'
import { accountRotation } from './rotation.js'
import { testLogins } from './test-logins.js'

const HOUR = 60 * 60_000
const NOW = Date.parse('2026-10-22T12:00:00Z')

function withFile(body: (path: string) => Promise<void> | void): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-accounts-'))
    try {
      await body(join(dir, 'accounts.json'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

test('the file is beside OpenAgent\'s own: under XDG_CONFIG_HOME when set, else dotted in the home', () => {
  assert.equal(accountsPath('claude', { XDG_CONFIG_HOME: '/x' }), '/x/openagent-claude-accounts.json')
  assert.equal(accountsPath('codex', { HOME: '/home/rom' }), '/home/rom/.openagent-codex-accounts.json')
})

test('with no file the person\'s own login is the one account; added ones go last, by a name of their own, in a file only this user reads', withFile(path => {
  assert.deepEqual(readAccounts(path), [{ name: OWN_NAME }])
  addAccount(' Dani ', 'sk-ant-oat01-dani', path, new Date(NOW))
  assert.deepEqual(readAccounts(path), [{ name: OWN_NAME }, { name: 'Dani', login: 'sk-ant-oat01-dani', added: '2026-10-22T12:00:00.000Z' }])
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.throws(() => addAccount('dani', 'sk-ant-oat01-other', path), /named dani already/)
  assert.throws(() => addAccount('  ', 'sk-ant-oat01-other', path), /needs a name/)
  // A page is shown everything but the logins.
  assert.deepEqual(shownAccounts(readAccounts(path)).map(a => [a.name, a.own, 'login' in a]), [[OWN_NAME, true, false], ['Dani', false, false]])
}))

test('one entry is the person\'s own login: another with no login is no account, and is left out', withFile(path => {
  // Written by an OpenAgent that named the login otherwise: read as no login, it was a second own row.
  writeFileSync(path, JSON.stringify({ accounts: [{ name: 'Suleiman' }, { name: 'Second account', token: 'sk-ant-oat01-old' }, { name: 'Dani', login: 'sk-ant-oat01-dani' }] }))
  assert.deepEqual(readAccounts(path).map(a => a.name), ['Suleiman', 'Dani'])
}))

test('the person\'s own login takes a name, but is never removed: the agent has it', withFile(path => {
  addAccount('Dani', 'sk-ant-oat01-dani', path)
  renameAccount(OWN_NAME, 'Rom', path)
  assert.throws(() => renameAccount('Rom', 'dani', path), /named dani already/)
  assert.deepEqual(readAccounts(path).map(a => a.name), ['Rom', 'Dani'])
  removeAccount('Rom', path)
  removeAccount('Dani', path)
  assert.deepEqual(readAccounts(path).map(a => a.name), ['Rom'])
}))

test('a run takes the first account not at a limit, or the one it was told to when that one is free; a limit that says no time keeps the account out five hours', withFile(path => {
  addAccount('Dani', 'sk-ant-oat01-dani', path)
  let accounts = readAccounts(path)
  assert.equal(pickAccount(accounts, NOW)?.name, OWN_NAME)
  assert.equal(pickAccount(accounts, NOW, 'Dani')?.name, 'Dani')
  accounts = markLimited(OWN_NAME, NOW + 2 * HOUR, NOW, path)
  assert.equal(pickAccount(accounts, NOW)?.name, 'Dani')
  assert.equal(pickAccount(accounts, NOW + 2 * HOUR + 1)?.name, OWN_NAME)
  accounts = markLimited('Dani', undefined, NOW, path)
  assert.equal(pickAccount(accounts, NOW), undefined)
  assert.equal(accounts.find(a => a.name === 'Dani')?.limitedUntil, NOW + 5 * HOUR)
  assert.equal(freesIn(NOW + 3 * HOUR + 20 * 60_000, NOW), '3 h 20 min')
  assert.equal(freesIn(NOW + 2 * HOUR, NOW), '2 h')
  assert.equal(freesIn(NOW + 12 * 60_000, NOW), '12 min')
  assert.equal(freesIn(NOW, NOW), 'less than a minute')
  assert.equal(freesIn(NOW + 20 * 24 * HOUR, NOW), '20 days')
}))

test('whether an account is added is asked of the list\'s own file: the person\'s own login alone is none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'accounts-added-'))
  try {
    const env = { XDG_CONFIG_HOME: dir }
    assert.equal(hasAddedAccount('claude', env), false)
    addAccount('Dani', 'x', accountsPath('claude', env))
    assert.equal(hasAddedAccount('claude', env), true)
    assert.equal(hasAddedAccount('codex', env), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a rotation reads the list of the environment it is asked in, or the file it was given, and takes the one it was told to first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'accounts-first-'))
  try {
    // The person's own login is there, as its agent reads the environment: without one, a run takes the added accounts.
    const env = { XDG_CONFIG_HOME: dir, OWN: 'own' }
    const claude = testLogins('claude', { ownLoginThere: given => given['OWN'] !== undefined })
    const codex = testLogins('codex', { ownLoginThere: given => given['OWN'] !== undefined })
    addAccount('Dani', 'x', accountsPath('codex', env))
    addAccount('Rom', 'y', accountsPath('codex', env))
    assert.equal(accountRotation(codex, { several: true }).first(env)?.name, 'This computer')
    assert.equal(accountRotation(claude, { several: true }).first(env)?.name, 'This computer')
    assert.equal(accountRotation(codex, { several: true, prefer: 'Rom' }).first(env)?.name, 'Rom')
    assert.equal(accountRotation(claude, { several: true, path: accountsPath('codex', env), prefer: 'Rom' }).first({})?.name, 'Rom')
    assert.equal(accountRotation(codex, { several: true }).first({ XDG_CONFIG_HOME: dir })?.name, 'Dani', 'no login of the own here: the first added one')
    markLimited('This computer', NOW + HOUR, NOW, accountsPath('codex', env))
    assert.equal(accountRotation(codex, { several: true, now: () => NOW }).first(env)?.name, 'Dani')
    assert.equal(accountRotation(claude, { several: true, path: accountsPath('codex', env), now: () => NOW, ownLoginThere: () => false }).first(env)?.name, 'Dani')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("one account per agent is the person's own login where the agent has it, else the first added one signed in, else the first added one, to sign in to again", () => {
  const own: AgentAccount = { name: OWN_NAME }
  const dani: AgentAccount = { name: 'Dani', login: 'x' }
  const rom: AgentAccount = { name: 'Rom', login: 'y' }
  const signedIn = (...names: string[]) => (account: AgentAccount): boolean => names.includes(account.name)
  assert.deepEqual(oneAccount([own, dani, rom], { ownThere: true, addedThere: signedIn('Dani', 'Rom') }), [own])
  assert.deepEqual(oneAccount([own, dani, rom], { ownThere: false, addedThere: signedIn('Rom') }), [rom], 'the one Connect signed in')
  assert.deepEqual(oneAccount([own, dani, rom], { ownThere: false, addedThere: signedIn() }), [dani])
  assert.deepEqual(oneAccount([own], { ownThere: false, addedThere: signedIn() }), [own], 'no login at all: a run on it says what is wrong')
  assert.deepEqual(oneAccount([rom], { ownThere: true, addedThere: signedIn('Rom') }), [rom], "a teammate's, of the accounts that are theirs")
})

test('with one account per agent, a session runs on it whatever it was told to take first, and a limit makes it leave for no other', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'accounts-one-'))
  try {
    const env = { XDG_CONFIG_HOME: dir, OWN: 'own' }
    const codex = testLogins('codex', { ownLoginThere: given => given['OWN'] !== undefined })
    addAccount('Dani', 'x', accountsPath('codex', env))
    addAccount('Rom', 'y', accountsPath('codex', env))
    assert.equal(accountRotation(codex, { prefer: 'Rom', only: ['Rom'] }).first(env)?.name, OWN_NAME, "a pick, or a profile's few, says nothing")
    assert.equal(accountRotation(codex, { prefer: 'Rom' }).first({ XDG_CONFIG_HOME: dir })?.name, 'Dani', 'no login of the own here: the first added one')
    const ran: string[] = []
    const limit = new Error("You've hit your limit")
    const turn = accountRotation(codex, { now: () => NOW }).turn(env, {
      current: {},
      text: 'go',
      opts: {},
      emit: () => {},
      stopped: () => false,
      continueFrom: () => {},
      run: async account => (ran.push(account.name), { limited: true, resetsAt: NOW + HOUR, failure: limit }),
    })
    await assert.rejects(turn, error => error === limit)
    assert.deepEqual(ran, [OWN_NAME])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
