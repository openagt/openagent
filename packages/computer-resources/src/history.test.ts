import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { COMPUTER } from '@openagt/local-data'
import { memoryStore } from '@openagt/local-data/testing'
import { readEarlier, readHours, saveEarlier, saveHours, together } from './history.js'
import { hour } from './test-hours.js'

test('two records of one hour are one: its minutes together, its shares weighed by them, the most agents at once', () => {
  assert.deepEqual(together(hour('2026-12-30T15', { minutes: 10, cpuShort: 4, short: 4, agents: 0.8, other: 0.1, atOnce: 3 }), hour('2026-12-30T15', { minutes: 30, memoryShort: 2, short: 2, agents: 0.4, other: 0.1, atOnce: 2 })), hour('2026-12-30T15', { minutes: 40, cpuShort: 4, memoryShort: 2, short: 6, agents: 0.5, other: 0.1, atOnce: 3 }))
})

test('what is saved adds to what was kept, a file a month, and is read in order', async () => {
  const store = memoryStore()
  await saveHours([hour('2026-12-31T23', { minutes: 5 }), hour('2027-01-01T00', { minutes: 5 })], store)
  await saveHours([hour('2027-01-01T00', { minutes: 7 }), hour('2026-11-02T08', { minutes: 1 })], store)
  assert.deepEqual((await readHours(store)).map(({ at, minutes }) => [at.slice(0, 13), minutes]), [['2026-11-02T08', 1], ['2026-12-31T23', 5], ['2027-01-01T00', 12]])
  assert.deepEqual(await store.list(COMPUTER, 'computer-resources'), ['computer-resources/2026-11.json', 'computer-resources/2026-12.json', 'computer-resources/2027-01.json'])
})

test('a file that cannot be read as one is no hours; the days counted from the logs are none of them', async () => {
  const store = memoryStore()
  await store.save(COMPUTER, { 'computer-resources/2026-12.json': '{"hours":' })
  assert.equal(await readEarlier(store), undefined)
  await saveEarlier({ '2026-11-21': 3 }, store)
  assert.deepEqual([await readHours(store), await readEarlier(store)], [[], { '2026-11-21': 3 }])
})
