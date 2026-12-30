import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { fakePlugins } from '@openagt/plugins/testing'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { UsageWindow } from '@openagt/agent-driver'
import { accountsPath, noteWindows } from './accounts.js'
import { addTestAccount as addAccount, allAccounts, renameTestAccount as renameAccount, testLogins } from './test-logins.js'
import { USAGE_FRESH_MS, usageNow } from './usage.js'
import { loginWiring } from './wiring.js'

// How full each account is as a page asks it (`usage`): the last reading at once, a new one taken
// behind the answer, which the next ask gets.

const NOW = 1_800_000_000_000

test("a page is answered at once: first with what each account's last run saw, then with the last reading, while a new one is taken behind it once it is old", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'account-rotation-usage-now-'))
  try {
    const env = { HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_STATE_HOME: join(dir, 'state') }
    const path = accountsPath('codex', env)
    addAccount('Dani', 'codex-dani', path)
    noteWindows('Dani', [{ window: 'five_hour', percentUsed: 10, resetsAt: NOW + 3_600_000 }], NOW - 60_000, path)
    let now = NOW
    let percent = 20
    let readings = 0
    let release: () => void = () => {}
    const codex = testLogins('codex', {
      usage: async account => {
        if (account.login === undefined) return undefined
        readings++
        await new Promise<void>(resolve => (release = resolve))
        return [{ window: 'five_hour', percentUsed: percent }] satisfies UsageWindow[]
      },
    })
    const wiring = { ...loginWiring(fakePlugins(), env), accounts: allAccounts(env), now: () => now, logins: () => Promise.resolve([codex]) }
    const dani = (answer: Record<string, unknown>) => (answer['codex'] as { name: string; windows: UsageWindow[]; at?: number }[]).find(account => account.name === 'Dani')
    const key = 'test-a'

    // No reading yet: what the last run saw, said with when it was, and a reading taken behind it.
    const first = await usageNow(wiring, key)
    assert.equal(first.reading, true)
    assert.deepEqual(dani(first), { name: 'Dani', windows: [{ window: 'five_hour', percentUsed: 10, resetsAt: NOW + 3_600_000 }], at: NOW - 60_000, unread: true })
    // Asked again while it is taken: no second reading.
    assert.equal((await usageNow(wiring, key)).reading, true)
    assert.equal(readings, 1)
    release()
    await new Promise(resolve => setImmediate(resolve))
    const second = await usageNow(wiring, key)
    assert.equal(second.reading, undefined)
    assert.deepEqual(dani(second)?.windows, [{ window: 'five_hour', percentUsed: 20 }])

    // Old: the last reading at once, a new one behind it, the next ask gets it.
    now += USAGE_FRESH_MS
    percent = 30
    const third = await usageNow(wiring, key)
    assert.equal(third.reading, true)
    assert.deepEqual(dani(third)?.windows, [{ window: 'five_hour', percentUsed: 20 }])
    // The reading behind it reads the accounts first: it is let go once it asks the agent.
    while (readings < 2) await new Promise(resolve => setImmediate(resolve))
    release()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(dani(await usageNow(wiring, key))?.windows, [{ window: 'five_hour', percentUsed: 30 }])
    assert.equal(readings, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('an account renamed since the last reading is what its last run saw, under its new name, until the next reading', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'account-rotation-usage-now-'))
  try {
    const env = { HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_STATE_HOME: join(dir, 'state') }
    const path = accountsPath('codex', env)
    addAccount('Dani', 'codex-dani', path)
    noteWindows('Dani', [{ window: 'five_hour', percentUsed: 10, resetsAt: NOW + 3_600_000 }], NOW - 60_000, path)
    const codex = testLogins('codex', { usage: async account => (account.login === undefined ? undefined : [{ window: 'five_hour', percentUsed: 20 }]) })
    const wiring = { ...loginWiring(fakePlugins(), env), accounts: allAccounts(env), now: () => NOW, logins: () => Promise.resolve([codex]) }
    const key = 'test-renamed'
    await usageNow(wiring, key)
    await new Promise(resolve => setImmediate(resolve))
    renameAccount('Dani', 'Dani W', path)
    const names = (answer: Record<string, unknown>) => (answer['codex'] as { name: string; windows: UsageWindow[] }[]).map(account => [account.name, account.windows[0]?.percentUsed])
    assert.deepEqual(names(await usageNow(wiring, key)), [['This computer', undefined], ['Dani W', 10]])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('an account added since a fresh reading is said unread and read at once, not once the reading is old (#2796)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'account-rotation-usage-now-'))
  try {
    const env = { HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_STATE_HOME: join(dir, 'state') }
    const path = accountsPath('codex', env)
    addAccount('Dani', 'codex-dani', path)
    let readings = 0
    const codex = testLogins('codex', {
      usage: async account => {
        if (account.login === undefined) return undefined
        readings++
        return [{ window: 'five_hour', percentUsed: account.name === 'Rom' ? 40 : 20 }] satisfies UsageWindow[]
      },
    })
    const wiring = { ...loginWiring(fakePlugins(), env), accounts: allAccounts(env), now: () => NOW, logins: () => Promise.resolve([codex]) }
    const rom = (answer: Record<string, unknown>) => (answer['codex'] as { name: string; windows: UsageWindow[]; unread?: true }[]).find(account => account.name === 'Rom')
    const key = 'test-added'
    await usageNow(wiring, key)
    await new Promise(resolve => setImmediate(resolve))
    const fresh = await usageNow(wiring, key)
    assert.equal(fresh.reading, undefined)
    assert.equal(readings, 1)

    // Added with the last reading still fresh: unread, with nothing of its own yet, and a reading taken for it now.
    addAccount('Rom', 'codex-rom', path)
    const added = await usageNow(wiring, key)
    assert.equal(added.reading, true)
    assert.deepEqual(rom(added), { name: 'Rom', windows: [], unread: true })
    await new Promise(resolve => setImmediate(resolve))
    const read = await usageNow(wiring, key)
    assert.equal(read.reading, undefined)
    assert.deepEqual(rom(read), { name: 'Rom', windows: [{ window: 'five_hour', percentUsed: 40 }] })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
