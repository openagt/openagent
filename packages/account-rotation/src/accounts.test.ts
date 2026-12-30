import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accountsPath, freesIn, markLimited, OWN_NAME, readAccounts } from '@openagt/sessions'
import { addAccount, pickAccount, removeAccount, renameAccount } from './accounts.js'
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

test('added accounts go last, after the person\'s own login, by a name of their own', withFile(path => {
  addAccount(' Dani ', 'sk-ant-oat01-dani', path, new Date(NOW))
  assert.deepEqual(readAccounts(path), [{ name: OWN_NAME }, { name: 'Dani', login: 'sk-ant-oat01-dani', added: '2026-10-22T12:00:00.000Z' }])
  assert.throws(() => addAccount('dani', 'sk-ant-oat01-other', path), /named dani already/)
  assert.throws(() => addAccount('  ', 'sk-ant-oat01-other', path), /needs a name/)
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

test('a rotation reads the list of the environment it is asked in, or the file it was given, and takes the one it was told to first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'accounts-first-'))
  try {
    // The person's own login is there, as its agent reads the environment: without one, a run takes the added accounts.
    const env = { XDG_CONFIG_HOME: dir, OWN: 'own' }
    const claude = testLogins('claude', { ownLoginThere: given => given['OWN'] !== undefined })
    const codex = testLogins('codex', { ownLoginThere: given => given['OWN'] !== undefined })
    addAccount('Dani', 'x', accountsPath('codex', env))
    addAccount('Rom', 'y', accountsPath('codex', env))
    assert.equal(accountRotation(codex).first(env)?.name, 'This computer')
    assert.equal(accountRotation(claude).first(env)?.name, 'This computer')
    assert.equal(accountRotation(codex, { prefer: 'Rom' }).first(env)?.name, 'Rom')
    assert.equal(accountRotation(claude, { path: accountsPath('codex', env), prefer: 'Rom' }).first({})?.name, 'Rom')
    assert.equal(accountRotation(codex).first({ XDG_CONFIG_HOME: dir })?.name, 'Dani', 'no login of the own here: the first added one')
    markLimited('This computer', NOW + HOUR, NOW, accountsPath('codex', env))
    assert.equal(accountRotation(codex, { now: () => NOW }).first(env)?.name, 'Dani')
    assert.equal(accountRotation(claude, { path: accountsPath('codex', env), now: () => NOW, ownLoginThere: () => false }).first(env)?.name, 'Dani')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
