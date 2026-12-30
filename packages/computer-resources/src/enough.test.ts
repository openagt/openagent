import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { verdictOf } from './enough.js'
import { hour } from './test-hours.js'

const NOW = Date.parse('2026-12-30T16:00:00Z')

test('short of CPU or memory more than a tenth of the time its agents were at work in 30 days, a computer is not powerful enough', () => {
  const old = hour('2026-10-01T10', { cpuShort: 60, short: 60 })
  assert.deepEqual(verdictOf([old, hour('2026-12-20T10', { cpuShort: 6, short: 6 })], NOW), { enough: true, cpuShort: 0.1, memoryShort: 0, short: 0.1 }, 'a tenth is not more than one, and October is long ago')
  assert.equal(verdictOf([old, hour('2026-12-20T10', { cpuShort: 7, short: 7 })], NOW).enough, false)
  // Neither is a tenth alone.
  assert.deepEqual(verdictOf([old, hour('2026-12-20T10', { minutes: 100, cpuShort: 8, memoryShort: 7, short: 15 })], NOW), { enough: false, cpuShort: 0.08, memoryShort: 0.07, short: 0.15 })
})

test('before an hour with an agent at work was measured, nothing is said; measured for less than 30 days, since when is', () => {
  assert.deepEqual(verdictOf([], NOW), { cpuShort: 0, memoryShort: 0, short: 0 })
  const first = hour('2026-12-30T14', { minutes: 59 })
  assert.deepEqual(verdictOf([first], NOW), { since: first.at, cpuShort: 0, memoryShort: 0, short: 0 })
  assert.deepEqual(verdictOf([first, hour('2026-12-30T15', { minutes: 1 })], NOW), { enough: true, since: first.at, cpuShort: 0, memoryShort: 0, short: 0 })
})
