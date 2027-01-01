import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rpcKind, type RpcComputerHost } from '@openagt/ui/rpc'
import { computerRpcHost } from '@openagt/ui/testing'
import { changeHistory } from './history.js'
import { cleanNow } from './lifecycle.js'
import { save, start, state } from './server.js'

// Settings › Cleanup's functions, against settings kept in memory and this computer's data, a test's own.

const caller = (owner: boolean): NonNullable<RpcComputerHost['caller']> => ({ login: 'sam', owner, owners: ['ann', 'bob'] }) as NonNullable<RpcComputerHost['caller']>

test('reading the state only reads; saving and starting change it', () => {
  assert.deepEqual([state, save, start].map(rpcKind), ['read', 'act', 'act'])
})

test('what can be rebuilt is on, after 14 days; whole folders, after 3 months, and entire sessions, after 12, are off, until a person says otherwise', async () => {
  const host = computerRpcHost()
  /** What is saved, without how full the disk is (`disk.test.ts`). */
  const saved = async () => {
    const { disks: _, measuring: __, ...rest } = await state(host, {})
    return rest
  }
  assert.deepEqual(await saved(), { rebuildable: true, rebuildableDays: 14, whole: false, wholeMonths: 3, entire: false, entireMonths: 12, cleaning: false })
  for (const change of [{ whole: true }, { wholeMonths: 6 }, { rebuildableDays: 7 }, { entire: true }, { entireMonths: 24 }]) assert.deepEqual(await save(host, change), { ok: true })
  assert.deepEqual(await saved(), { rebuildable: true, rebuildableDays: 7, whole: true, wholeMonths: 6, entire: true, entireMonths: 24, cleaning: false })
})

test('whole folders and entire sessions switched on switch what can be rebuilt on, never each other; it switched off switches both off, and on again neither', async () => {
  const host = computerRpcHost()
  /** What is on once `change` is saved. */
  const after = async (change: Parameters<typeof save>[1]) => {
    assert.deepEqual(await save(host, change), { ok: true })
    const { rebuildable, whole, entire } = await state(host, {})
    return { rebuildable, whole, entire }
  }
  assert.deepEqual(await after({ rebuildable: false }), { rebuildable: false, whole: false, entire: false })
  assert.deepEqual(await after({ entire: true }), { rebuildable: true, whole: false, entire: true })
  assert.deepEqual(await after({ whole: true }), { rebuildable: true, whole: true, entire: true })
  assert.deepEqual(await after({ entire: false }), { rebuildable: true, whole: true, entire: false })
  assert.deepEqual(await after({ rebuildable: false }), { rebuildable: false, whole: false, entire: false })
  assert.deepEqual(await after({ rebuildable: true }), { rebuildable: true, whole: false, entire: false })
})

test('a period that is no whole number, or out of its reach, is refused, and the one saved stays', async () => {
  const host = computerRpcHost()
  for (const months of [0, -1, 1.5, 121, NaN, '3' as unknown as number]) for (const change of [{ wholeMonths: months }, { entireMonths: months }]) assert.deepEqual(await save(host, change), { ok: false, error: 'Enter a whole number of months, from 1 to 120.' })
  for (const rebuildableDays of [0, 1.5, 3651]) assert.deepEqual(await save(host, { rebuildableDays }), { ok: false, error: 'Enter a whole number of days, from 1 to 3650.' })
  const { rebuildableDays, wholeMonths, entireMonths } = await state(host, {})
  assert.deepEqual([rebuildableDays, wholeMonths, entireMonths], [14, 3, 12])
})

test('on a computer shared by a team, everyone sees the last cleanup, and only its owners change anything', async () => {
  const last = { at: '2026-12-20T00:00:00.000Z' }
  await changeHistory(history => ({ ...history, last }))
  const member = computerRpcHost({ caller: caller(false) })
  const refused = { ok: false, error: 'Only @ann or @bob changes this.' }
  assert.deepEqual(await save(member, { whole: true }), refused)
  assert.deepEqual(await start(member, {}), refused)
  const seen = await state(member, {})
  assert.deepEqual([seen.refused, seen.whole, seen.last], [refused.error, false, last])
  const owner = computerRpcHost({ caller: caller(true) })
  assert.deepEqual(await save(owner, { whole: true }), { ok: true })
  assert.equal((await state(owner, {})).refused, undefined)
})

test('a cleanup that failed as a whole is said on the page with why, until one went through', async () => {
  const host = computerRpcHost()
  await cleanNow({ ...host, projects: async () => Promise.reject(new Error('ENOSPC: no space left on device')) })
  assert.equal((await state(host, {})).last?.error, 'The cleanup stopped: ENOSPC: no space left on device')
  await cleanNow(host)
  assert.equal((await state(host, {})).last?.error, undefined)
})
