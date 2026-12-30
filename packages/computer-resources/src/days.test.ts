import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { dayOf, daysOf } from './days.js'
import { mostAtOnce, stretches } from './earlier.js'
import type { Hour } from './history.js'
import { hour } from './test-hours.js'

/** A moment by this computer's clock, as the days are. */
const at = (day: number, hours: number, minutes = 0): number => new Date(2026, 11, day, hours, minutes).getTime()
const on = (day: number, hours: number, given: Partial<Hour>): Hour => ({ ...hour(''), at: new Date(at(day, hours)).toISOString(), ...given })

test('every day since the first agent at work, one with none too: what was measured of it, weighed by its minutes, and the most at once', () => {
  const hours = [on(29, 9, { minutes: 10, short: 5, agents: 0.9, other: 0.1, atOnce: 2 }), on(29, 14, { minutes: 30, short: 5, agents: 0.5, other: 0.1, atOnce: 6 })]
  const days = daysOf(hours, { '2026-12-26': 3, '2026-12-29': 4 }, at(30, 12))
  assert.deepEqual(days.map(({ day, atOnce }) => [day, atOnce]), [['2026-12-26', 3], ['2026-12-27', 0], ['2026-12-28', 0], ['2026-12-29', 6], ['2026-12-30', 0]])
  assert.deepEqual(days.map(({ measured }) => measured && Object.values(measured).map(share => Math.round(share * 100) / 100)), [undefined, undefined, undefined, [0.25, 0.6, 0.1], undefined])
})

test('with nothing known yet there is today alone', () => {
  assert.deepEqual(daysOf([], {}, at(30, 12)), [{ day: '2026-12-30', atOnce: 0 }])
})

test('an agent was at work from a line of its log to the next, but for a pause of more than 15 minutes', () => {
  assert.deepEqual(stretches([at(1, 9, 20), at(1, 9), at(1, 9, 10), at(1, 9, 36), at(1, 9, 40)]), [[at(1, 9), at(1, 9, 20)], [at(1, 9, 36), at(1, 9, 40)]])
  assert.deepEqual(stretches([]), [])
})

test('the most at once each day: one that goes on past midnight counts on each day it does', () => {
  assert.deepEqual(mostAtOnce([[at(1, 9), at(1, 11)], [at(1, 10), at(1, 12)], [at(1, 13), at(1, 14)], [at(1, 23), at(4, 1)], [at(3, 5), at(3, 6)]]), { '2026-12-01': 2, '2026-12-02': 1, '2026-12-03': 2, '2026-12-04': 1 })
  assert.equal(dayOf(at(1, 0)), '2026-12-01')
})
