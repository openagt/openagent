import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { accountKey, countedAccount } from './counted.js'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const NOW = Date.parse('2026-12-30T12:00:00Z')
const week = (percentUsed: number, days = 3) => ({ window: 'seven_day', percentUsed, resetsAt: NOW + days * DAY })

test('an account counts by its week, or by its month where its plan has none, as much as its plan lets it use', () => {
  assert.deepEqual(countedAccount('claude', { plan: 'ultra', windows: [{ window: 'five_hour', percentUsed: 90 }, week(40)] }, NOW), { capacity: 20, percentUsed: 40, lasts: 7 * DAY, resetsAt: NOW + 3 * DAY })
  assert.deepEqual(countedAccount('codex', { plan: 'free', windows: [{ window: 'thirty_day', percentUsed: 1 }] }, NOW), { capacity: 0.1, percentUsed: 1, lasts: 30 * DAY })
})

test('one gone past its reset is empty again', () => {
  assert.equal(countedAccount('claude', { windows: [week(97, -1)] }, NOW)?.percentUsed, 0)
  assert.equal(countedAccount('claude', { windows: [week(100, -1)] }, NOW)?.outUntil, undefined)
})

test('out until the last of what keeps it out is over: a limit it hit, or one of its own used up, never the week of one model', () => {
  assert.equal(countedAccount('claude', { windows: [{ window: 'five_hour', percentUsed: 100, resetsAt: NOW + HOUR }, week(40)] }, NOW)?.outUntil, NOW + HOUR)
  assert.equal(countedAccount('claude', { windows: [week(40)], limitedUntil: NOW + DAY }, NOW)?.outUntil, NOW + DAY)
  assert.equal(countedAccount('claude', { windows: [week(40)], limitedUntil: NOW - DAY }, NOW)?.outUntil, undefined)
  assert.equal(countedAccount('claude', { windows: [week(40), { window: 'seven_day_opus', percentUsed: 100, resetsAt: NOW + DAY }] }, NOW)?.outUntil, undefined)
})

test('one its agent refuses, or nothing was read of, does not count', () => {
  assert.equal(countedAccount('claude', { windows: [week(40)], limitedUntil: NOW + DAY, refused: 'no paid plan' }, NOW), undefined)
  assert.equal(countedAccount('claude', { windows: [] }, NOW), undefined)
  assert.equal(countedAccount('claude', { windows: [{ window: 'five_hour', percentUsed: 3 }] }, NOW), undefined)
})

test('an account keeps its key when it is renamed', () => {
  assert.equal(accountKey({ own: true, name: 'This computer' }), 'own')
  assert.equal(accountKey({ own: false, added: '2026-12-01T10:00:00Z', name: 'Dani' }), accountKey({ own: false, added: '2026-12-01T10:00:00Z', name: 'Daniela' }))
  assert.equal(accountKey({ own: false, name: 'Dani' }), 'Dani')
})
