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

test('what can be rebuilt is on and whole folders off, after 3 months, until a person says otherwise', async () => {
  const host = computerRpcHost()
  assert.deepEqual(await state(host, {}), { rebuildable: true, whole: false, wholeMonths: 3, cleaning: false, cleanUps: [] })
  assert.deepEqual(await save(host, { whole: true }), { ok: true })
  assert.deepEqual(await save(host, { wholeMonths: 6 }), { ok: true })
  assert.deepEqual(await save(host, { rebuildable: false }), { ok: true })
  const { rebuildable, whole, wholeMonths } = await state(host, {})
  assert.deepEqual({ rebuildable, whole, wholeMonths }, { rebuildable: false, whole: true, wholeMonths: 6 })
})

test('a number of months that is none, or under 1, is refused, and the one saved stays', async () => {
  const host = computerRpcHost()
  for (const wholeMonths of [0, -1, 1.5, 121, NaN, '3' as unknown as number]) assert.deepEqual(await save(host, { wholeMonths }), { ok: false, error: 'Say a whole number of months, from 1 to 120.' })
  assert.equal((await state(host, {})).wholeMonths, 3)
})

test('on a machine shared by a team, only its owners change it, and see which sessions were cleaned', async () => {
  const session = { id: 'run-1', name: 'fix the shop', what: 'rebuildable', bytes: 2048 } as const
  await changeHistory(history => ({ ...history, looked: '2026-12-20T00:00:00.000Z', cleanUps: [{ at: '2026-12-20T00:00:00.000Z', sessions: [session], failed: [] }] }))
  const member = computerRpcHost({ caller: caller(false) })
  const refused = { ok: false, error: 'Only @ann or @bob changes this.' }
  assert.deepEqual(await save(member, { whole: true }), refused)
  assert.deepEqual(await start(member, {}), refused)
  const seen = await state(member, {})
  assert.equal(seen.refused, refused.error)
  assert.equal(seen.whole, false)
  assert.deepEqual(seen.cleanUps, [{ at: '2026-12-20T00:00:00.000Z', count: 1, bytes: 2048 }])
  const owner = computerRpcHost({ caller: caller(true) })
  assert.deepEqual(await save(owner, { whole: true }), { ok: true })
  assert.deepEqual((await state(owner, {})).cleanUps, [{ at: '2026-12-20T00:00:00.000Z', count: 1, bytes: 2048, sessions: [session], failed: [] }])
})
