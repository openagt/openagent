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

test('what can be rebuilt is on, after 14 days, and whole folders off, after 3 months, until a person says otherwise', async () => {
  const host = computerRpcHost()
  assert.deepEqual(await state(host, {}), { rebuildable: true, rebuildableDays: 14, whole: false, wholeMonths: 3, cleaning: false })
  for (const change of [{ whole: true }, { wholeMonths: 6 }, { rebuildable: false }, { rebuildableDays: 7 }]) assert.deepEqual(await save(host, change), { ok: true })
  assert.deepEqual(await state(host, {}), { rebuildable: false, rebuildableDays: 7, whole: true, wholeMonths: 6, cleaning: false })
})

test('a period that is no whole number, or out of its reach, is refused, and the one saved stays', async () => {
  const host = computerRpcHost()
  for (const wholeMonths of [0, -1, 1.5, 121, NaN, '3' as unknown as number]) assert.deepEqual(await save(host, { wholeMonths }), { ok: false, error: 'Say a whole number of months, from 1 to 120.' })
  for (const rebuildableDays of [0, 1.5, 3651]) assert.deepEqual(await save(host, { rebuildableDays }), { ok: false, error: 'Say a whole number of days, from 1 to 3650.' })
  const { rebuildableDays, wholeMonths } = await state(host, {})
  assert.deepEqual([rebuildableDays, wholeMonths], [14, 3])
})

test('on a machine shared by a team, everyone sees the last clean-up, and only its owners change anything', async () => {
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
