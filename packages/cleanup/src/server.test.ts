import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rpcKind, type RpcComputerHost } from '@openagt/ui/rpc'
import { computerRpcHost } from '@openagt/ui/testing'
import { changeHistory } from './history.js'
import { save, start, state } from './server.js'

// Settings › Cleanup's functions, against settings kept in memory and this computer's data, a test's own.

const caller = (owner: boolean): NonNullable<RpcComputerHost['caller']> => ({ login: 'sam', owner, owners: ['ann', 'bob'] }) as NonNullable<RpcComputerHost['caller']>

test('reading the state only reads; saving and starting change it', () => {
  assert.deepEqual([state, save, start].map(rpcKind), ['read', 'act', 'act'])
})

test('what can be rebuilt is deleted, after 14 days; whole folders, after 3 months, and entire sessions, after 12, only once a person picks so', async () => {
  const host = computerRpcHost()
  /** What is saved, without how full the disk is (`disk.test.ts`). */
  const saved = async () => {
    const { disks: _, measuring: __, ...rest } = await state(host, {})
    return rest
  }
  assert.deepEqual(await saved(), { level: 'rebuildable', rebuildableDays: 14, wholeMonths: 3, entireMonths: 12, cleaning: false })
  for (const change of [{ wholeMonths: 6 }, { rebuildableDays: 7 }, { level: 'entire' as const }, { entireMonths: 24 }]) assert.deepEqual(await save(host, change), { ok: true })
  assert.deepEqual(await saved(), { level: 'entire', rebuildableDays: 7, wholeMonths: 6, entireMonths: 24, cleaning: false })
  assert.deepEqual(await save(host, { level: 'all' as 'entire' }), { ok: false, error: 'Pick what to delete.' })
  assert.equal((await saved()).level, 'entire')
})

test('a period that is no whole number, or out of its reach, is refused, and the one saved stays', async () => {
  const host = computerRpcHost()
  for (const months of [0, -1, 1.5, 121, NaN, '3' as unknown as number]) for (const change of [{ wholeMonths: months }, { entireMonths: months }]) assert.deepEqual(await save(host, change), { ok: false, error: 'Say a whole number of months, from 1 to 120.' })
  for (const rebuildableDays of [0, 1.5, 3651]) assert.deepEqual(await save(host, { rebuildableDays }), { ok: false, error: 'Say a whole number of days, from 1 to 3650.' })
  const { rebuildableDays, wholeMonths, entireMonths } = await state(host, {})
  assert.deepEqual([rebuildableDays, wholeMonths, entireMonths], [14, 3, 12])
})

test('on a machine shared by a team, everyone sees the last cleanup, and only its owners change anything', async () => {
  const last = { at: '2026-12-20T00:00:00.000Z' }
  await changeHistory(history => ({ ...history, last }))
  const member = computerRpcHost({ caller: caller(false) })
  const refused = { ok: false, error: 'Only @ann or @bob changes this.' }
  assert.deepEqual(await save(member, { level: 'whole' }), refused)
  assert.deepEqual(await start(member, {}), refused)
  const seen = await state(member, {})
  assert.deepEqual([seen.refused, seen.level, seen.last], [refused.error, 'rebuildable', last])
  const owner = computerRpcHost({ caller: caller(true) })
  assert.deepEqual(await save(owner, { level: 'whole' }), { ok: true })
  assert.equal((await state(owner, {})).refused, undefined)
})
