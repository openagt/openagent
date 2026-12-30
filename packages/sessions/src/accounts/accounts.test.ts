import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentAccount } from '@openagt/agent-driver'
import type { TeamCaller } from '@openagt/team'
import { accountsPath, changeAccounts, freesIn, isLimited, markFree, markLimited, OWN_NAME, readAccounts, readingHasRoom, shownAccounts } from './accounts.js'
import { createPlugins } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { accountsOf, sessionAccounts } from './given.js'
import type { SessionAccounts } from '../plugin.js'

const HOUR = 60 * 60_000
const NOW = Date.parse('2026-10-22T12:00:00Z')

function withDir(body: (dir: string) => Promise<void> | void): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-accounts-'))
    try {
      await body(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

/** An account added beside the own login, as the plugin that adds them writes it. */
const added = (name: string, login: string, more: Partial<AgentAccount> = {}): ((accounts: AgentAccount[]) => AgentAccount[]) => accounts => [...accounts, { name, login, ...more }]

test("the file is beside OpenAgent's own: under XDG_CONFIG_HOME when set, else dotted in the home", () => {
  assert.equal(accountsPath('claude', { XDG_CONFIG_HOME: '/x' }), '/x/openagent-claude-accounts.json')
  assert.equal(accountsPath('codex', { HOME: '/home/rom' }), '/home/rom/.openagent-codex-accounts.json')
})

test("with no file the person's own login is the one account; the file is one only this user reads, and a page is shown everything but the logins", withDir(dir => {
  const path = join(dir, 'accounts.json')
  assert.deepEqual(readAccounts(path), [{ name: OWN_NAME }])
  changeAccounts(added('Dani', 'sk-ant-oat01-dani'), path)
  assert.deepEqual(readAccounts(path), [{ name: OWN_NAME }, { name: 'Dani', login: 'sk-ant-oat01-dani' }])
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.deepEqual(shownAccounts(readAccounts(path)).map(a => [a.name, a.own, 'login' in a]), [[OWN_NAME, true, false], ['Dani', false, false]])
}))

test("one entry is the person's own login: another with no login is no account, and is left out", withDir(dir => {
  const path = join(dir, 'accounts.json')
  // Written by an OpenAgent that named the login otherwise: read as no login, it was a second own row.
  writeFileSync(path, JSON.stringify({ accounts: [{ name: 'Suleiman' }, { name: 'Second account', token: 'sk-ant-oat01-old' }, { name: 'Dani', login: 'sk-ant-oat01-dani' }] }))
  assert.deepEqual(readAccounts(path).map(a => a.name), ['Suleiman', 'Dani'])
}))

test('a limit keeps an account out until it frees, five hours when it says no time; a reading with room frees it', withDir(dir => {
  const path = join(dir, 'accounts.json')
  changeAccounts(added('Dani', 'x'), path)
  let accounts = markLimited(OWN_NAME, NOW + 2 * HOUR, NOW, path)
  assert.equal(isLimited(accounts[0]!, NOW), true)
  assert.equal(isLimited(accounts[0]!, NOW + 2 * HOUR + 1), false)
  accounts = markLimited('Dani', undefined, NOW, path)
  assert.equal(accounts.find(a => a.name === 'Dani')?.limitedUntil, NOW + 5 * HOUR)
  assert.equal(isLimited(markFree('Dani', path).find(a => a.name === 'Dani')!, NOW), false)
  assert.equal(readingHasRoom([{ window: 'five_hour', percentUsed: 40 }], NOW), true)
  assert.equal(readingHasRoom([{ window: 'seven_day', percentUsed: 100, resetsAt: NOW + HOUR }], NOW), false)
  assert.equal(readingHasRoom([{ window: 'seven_day', percentUsed: 100, resetsAt: NOW + HOUR }], NOW + HOUR), true, 'the window used up has reset')
  assert.equal(readingHasRoom([{ window: 'five_hour', percentUsed: 100 }], NOW + 10 * HOUR), false, 'no reset said: still used up')
  assert.equal(readingHasRoom([{ window: 'seven_day_opus', percentUsed: 100, resetsAt: NOW + HOUR }, { window: 'five_hour', percentUsed: 10 }], NOW), true, "one model's own week leaves the account's other models running")
  assert.equal(readingHasRoom([], NOW), false, 'a reading that says no window says no room')
  assert.equal(freesIn(NOW + 3 * HOUR + 20 * 60_000, NOW), '3 h 20 min')
  assert.equal(freesIn(NOW + 2 * HOUR, NOW), '2 h')
  assert.equal(freesIn(NOW + 12 * 60_000, NOW), '12 min')
  assert.equal(freesIn(NOW, NOW), 'less than a minute')
  assert.equal(freesIn(NOW + 20 * 24 * HOUR, NOW), '20 days')
}))

test("sessions take the accounts a plugin gives (#2930); without one, the agent's own login alone, which a teammate's sessions may not take", withDir(dir => {
  const env = { XDG_CONFIG_HOME: dir }
  changeAccounts(added('Dani', 'x', { owner: 'dani' }), accountsPath('claude', env))
  const owner: TeamCaller = { login: 'rom', owner: true, owners: ['rom'] }
  const teammate: TeamCaller = { login: 'dani', owner: false, owners: ['rom'] }
  assert.deepEqual(accountsOf(undefined, 'claude', undefined, env).map(a => a.name), [OWN_NAME])
  assert.deepEqual(accountsOf(undefined, 'claude', owner, env).map(a => a.name), [OWN_NAME])
  assert.deepEqual(accountsOf(undefined, 'claude', teammate, env), [], "the own login is the owners': a teammate's sessions have none")
  const given: SessionAccounts = { of: (list, caller, inEnv) => readAccounts(accountsPath(list, inEnv)).filter(a => caller === undefined || a.owner === caller.login), rotation: () => ({ first: () => undefined, turn: () => Promise.reject(new Error('no turn')) }) }
  assert.deepEqual(accountsOf(given, 'claude', teammate, env).map(a => a.name), ['Dani'], "the plugin's list is the one sessions take")
}))

test('a plugin that is on gives sessions their accounts, unless the session goes without it', async () => {
  const accounts: SessionAccounts = { of: () => [], rotation: () => ({ first: () => undefined, turn: () => Promise.reject(new Error('no turn')) }) }
  const rotating = { name: 'rotating', plugin: { scope: 'computer' as const, label: 'Rotating', about: 'Accounts beside the own login.' }, sessions: { accounts } }
  const plugins = createPlugins([{ module: rotating, on: true }], { store: memoryStore() })
  assert.equal(await sessionAccounts(plugins), accounts)
  assert.equal(await sessionAccounts(plugins, { plugins: { without: ['rotating'] } }), undefined, 'its session went without it: the own login alone')
  await plugins.setEnabled('rotating', false)
  assert.equal(await sessionAccounts(plugins), undefined, 'switched off')
})
