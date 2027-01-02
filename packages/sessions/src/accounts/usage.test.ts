import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { fakePlugins } from '@openagt/plugins/testing'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { AgentLogins } from '@openagt/agent-driver'
import { testAgent } from '../engine/session-test-support.js'
import type { SessionPlugin } from '../plugin.js'
import { accountsPath, addAccount, markLimited, noteWindows, readAccounts } from './accounts.js'
import { runCli } from './cli.js'
import { testLogins } from './test-logins.js'
import { readAccountUsage, readUsage } from './usage.js'
import { loginWiring } from './wiring.js'

// How full each account is: what its agent reads now (`AgentProvider.accounts`, tested in each adapter),
// else what its last session saw.

const NOW = 1_800_000_000_000
const HOUR = 3_600_000

async function inDir(body: (env: NodeJS.ProcessEnv) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'account-rotation-usage-'))
  try {
    await body({ HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_STATE_HOME: join(dir, 'state') })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

type Said = Record<string, { name: string; windows: { window: string; percentUsed: number; resetsAt?: number }[]; at?: number }[]>

async function usage(env: NodeJS.ProcessEnv, ...logins: AgentLogins[]): Promise<Said> {
  const out: string[] = []
  const code = await runCli(['usage'], { stdout: line => out.push(line), stderr: () => {}, env, wiring: { ...loginWiring(fakePlugins(), env), now: () => NOW, logins: () => Promise.resolve(logins) } })
  assert.equal(code, 0)
  return JSON.parse(out[0]!) as Said
}

test("each list's accounts in the order sessions try them, as their agent reads them now: shortest window first, one no person reads left out", () =>
  inDir(async env => {
    addAccount('Dani', 'codex-dani', accountsPath('codex', env))
    const asked: string[] = []
    const codex = testLogins('codex', {
      usage: account => {
        asked.push(account.name)
        return Promise.resolve(account.login === undefined ? undefined : [{ window: 'seven_day', percentUsed: 12 }, { window: 'seven_day_opus', percentUsed: 90 }, { window: 'five_hour', percentUsed: 2 }])
      },
    })
    const said = await usage(env, testLogins('claude'), codex)
    assert.deepEqual(Object.keys(said), ['claude', 'codex'])
    assert.deepEqual(asked, ['This computer', 'Dani'])
    assert.deepEqual(said['codex'], [
      { name: 'This computer', windows: [] },
      { name: 'Dani', windows: [{ window: 'five_hour', percentUsed: 2 }, { window: 'seven_day', percentUsed: 12 }] },
    ])
  }))

test("an agent's reading says the order sessions take the accounts in, so it is the one the resets on the page say (#3418)", () =>
  inDir(async env => {
    const path = accountsPath('codex', env)
    for (const name of ['Dani', 'Free']) addAccount(name, name, path)
    const resets: Record<string, number> = { 'This computer': 5, Dani: 2, Free: 1 }
    const codex = testLogins('codex', {
      usage: account => Promise.resolve([{ window: 'seven_day', percentUsed: 12, resetsAt: NOW + resets[account.name]! * HOUR }]),
      whoIs: account => Promise.resolve({ plan: account.name === 'Free' ? 'free' : 'pro' }),
    })
    await usage(env, codex)
    assert.deepEqual((await usage(env, codex))['codex']!.map(one => one.name), ['Dani', 'This computer', 'Free'])
  }))

test("an account its agent cannot read now says what its last session saw, as of then, a window gone past its reset empty again; its login is never said", () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    addAccount('Work', 'sk-ant-oat01-secret', path)
    noteWindows('Work', [{ window: 'five_hour', percentUsed: 80, resetsAt: NOW - HOUR }, { window: 'seven_day', percentUsed: 40, resetsAt: NOW + HOUR }], NOW - 2 * HOUR, path)
    const said = await usage(env, testLogins('claude'))
    assert.deepEqual(said['claude']!.find(one => one.name === 'Work'), { name: 'Work', windows: [{ window: 'five_hour', percentUsed: 0, resetsAt: NOW - HOUR }, { window: 'seven_day', percentUsed: 40, resetsAt: NOW + HOUR }], at: NOW - 2 * HOUR })
    assert.doesNotMatch(JSON.stringify(said), /secret/)
  }))

test('a reading that throws is the same as none: what the last session saw, or nothing', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    noteWindows('This computer', [{ window: 'seven_day', percentUsed: 30, resetsAt: NOW + HOUR }], NOW - HOUR, path)
    const said = await usage(env, testLogins('claude', { usage: () => Promise.reject(new Error('claude is not installed')) }), testLogins('codex', { usage: () => Promise.reject(new Error('no Codex here')) }))
    assert.deepEqual(said['claude'], [{ name: 'This computer', windows: [{ window: 'seven_day', percentUsed: 30, resetsAt: NOW + HOUR }], at: NOW - HOUR }])
    assert.deepEqual(said['codex'], [{ name: 'This computer', windows: [] }])
  }))

test('an account a limit keeps out is read since its limit, and freed when its agent says it has room again (a bigger plan); one still used up stays out', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    addAccount('Dani', 'd', path)
    addAccount('Rom', 'r', path)
    markLimited('This computer', NOW + 2 * HOUR, NOW - HOUR, path)
    markLimited('Dani', NOW + 3 * HOUR, NOW - HOUR, path)
    const asked: [string, number | undefined][] = []
    const claude = testLogins('claude', {
      usage: (account, _env, since) => {
        asked.push([account.name, since])
        return Promise.resolve(account.name === 'Dani' ? [{ window: 'five_hour', percentUsed: 100, resetsAt: NOW + 3 * HOUR }] : [{ window: 'five_hour', percentUsed: 5 }])
      },
    })
    await usage(env, claude)
    assert.deepEqual(asked, [
      ['This computer', NOW - HOUR],
      ['Dani', NOW - HOUR],
      ['Rom', undefined],
    ])
    assert.deepEqual(readAccounts(path).map(account => [account.name, account.limitedUntil]), [
      ['This computer', undefined],
      ['Dani', NOW + 3 * HOUR],
      ['Rom', undefined],
    ])
  }))

test('checked again by hand, an account a limit keeps out is read anew, no reading kept from before now answering; the others as always', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    addAccount('Dani', 'd', path)
    markLimited('Dani', NOW + 3 * HOUR, NOW - HOUR, path)
    const asked: [string, number | undefined][] = []
    const claude = testLogins('claude', { usage: (account, _env, since) => (asked.push([account.name, since]), Promise.resolve(undefined)) })
    await readUsage({ ...loginWiring(fakePlugins(), env), now: () => NOW, logins: () => Promise.resolve([claude]) }, true)
    assert.deepEqual(asked, [
      ['This computer', undefined],
      ['Dani', NOW],
    ])
    assert.equal(readAccounts(path)[1]!.limitedUntil, NOW + 3 * HOUR, 'no reading: the limit stands')
  }))

test('an account with no reading whose plan ended is kept out as one its agent refused, saying why; one with a reading has a plan (#3249)', () =>
  inDir(async env => {
    const path = accountsPath('claude', env)
    addAccount('Dani', 'd', path)
    addAccount('Rom', 'r', path)
    const claude = testLogins('claude', {
      usage: account => Promise.resolve(account.name === 'Rom' ? [{ window: 'seven_day', percentUsed: 5 }] : undefined),
      planEnded: account => (account.login !== undefined ? 'Its plan ended' : undefined),
    })
    await usage(env, claude)
    assert.deepEqual(readAccounts(path).map(account => [account.name, account.refused, account.limitedAt]), [
      ['This computer', undefined, undefined],
      ['Dani', 'Its plan ended', NOW],
      ['Rom', undefined, undefined],
    ])
  }))

test('one account read for what starts sessions by itself: as its own agent provider reads it now, never what its last session saw in its place', async () => {
  const work = { name: 'Work', login: 'w', windows: [{ window: 'seven_day', percentUsed: 10, resetsAt: NOW + HOUR }], windowsAt: NOW - HOUR }
  const windows = [{ window: 'seven_day', percentUsed: 90, resetsAt: NOW + HOUR }, { window: 'seven_day_opus', percentUsed: 95 }]
  const claude = { ...testAgent('claude-code'), accounts: testLogins('claude', { usage: async () => windows }) }
  const codex = { ...testAgent('codex'), accounts: testLogins('codex', { usage: () => Promise.reject(new Error('no Codex here')) }) }
  const plugins = fakePlugins<SessionPlugin>({ sessions: { agents: [claude, codex] } })
  assert.deepEqual(await readAccountUsage(plugins, 'claude-code', work), windows)
  assert.equal(await readAccountUsage(plugins, 'codex', work), undefined, 'it cannot be read')
  assert.equal(await readAccountUsage(plugins, 'gemini', work), undefined, 'no such agent provider')
})
