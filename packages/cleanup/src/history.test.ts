import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { COMPUTER } from '@openagt/local-data'
import { memoryStore } from '@openagt/local-data/testing'
import { changeHistory, readHistory, tellOnce } from './history.js'

test('nothing is kept at first, a file that cannot be read counts as none, and the last ten clean-ups are kept', async () => {
  const store = memoryStore()
  assert.deepEqual(await readHistory(store), { cleanUps: [], untold: {} })
  await store.save(COMPUTER, async () => ({ 'cleanup.json': '{ half' }))
  assert.deepEqual(await readHistory(store), { cleanUps: [], untold: {} })
  for (let day = 10; day < 25; day++) await changeHistory(history => ({ ...history, cleanUps: [{ at: `2026-12-${day}T00:00:00.000Z`, sessions: [], failed: [] }, ...history.cleanUps] }), store)
  const { cleanUps } = await readHistory(store)
  assert.deepEqual([cleanUps.length, cleanUps[0]?.at.slice(0, 10), cleanUps.at(-1)?.at.slice(0, 10)], [10, '2026-12-24', '2026-12-15'])
})

test('a session is told once what was deleted of it, and one nothing was deleted of is told nothing', async () => {
  const store = memoryStore()
  const at = '2026-12-20T08:00:00.000Z'
  await changeHistory(history => ({ ...history, untold: { built: { at, what: 'rebuildable' }, gone: { at, what: 'whole' } } }), store)
  assert.equal(await tellOnce('other', store), undefined)
  assert.match((await tellOnce('built', store)) ?? '', /deleted node_modules and build folders from this session's folder on 2026-12-20.*Install and build again/)
  assert.equal(await tellOnce('built', store), undefined)
  assert.match((await tellOnce('gone', store)) ?? '', /deleted this session's whole folder on 2026-12-20.*work that was not pushed may be gone/)
  assert.deepEqual((await readHistory(store)).untold, {})
})
