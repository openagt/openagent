import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { describe, test } from 'node:test'
import { leftOf, paceFor, type CountedAccount } from './advice.js'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const MONTH = 30 * DAY
const NOW = Date.parse('2026-12-30T12:00:00Z')

/** An account whose week resets in `days`, `left` percent of it left. */
const week = (left: number, days: number, capacity = 20): CountedAccount => ({ capacity, percentUsed: 100 - left, lasts: WEEK, resetsAt: NOW + days * DAY })
const month = (left: number, days: number, capacity = 1): CountedAccount => ({ capacity, percentUsed: 100 - left, lasts: MONTH, resetsAt: NOW + days * DAY })
const advice = (...accounts: CountedAccount[]) => paceFor(accounts, NOW).advice
/** Equal but for the rounding of a division. */
const close = (is: number, be: number): void => assert.ok(Math.abs(is - be) < 0.005, `${is} is not ${be}`)
const leftOnPace = (...accounts: CountedAccount[]) => paceFor(accounts, NOW).leftOnPace

describe('what to do about the pace', () => {
  test('from far too fast to far too slow, halfway through the week', () => {
    assert.deepEqual([15, 35, 49, 51, 57, 80].map(left => advice(week(left, 3.5))), ['slow-down-a-lot', 'slow-down-a-little', 'slow-down-a-little', 'on-pace', 'use-a-bit-more', 'use-more'])
  })

  test('how much is left does not say it alone: the same share is too little long before the reset, and too much right before it', () => {
    assert.deepEqual([5, 3, 1].map(days => advice(week(39, days))), ['slow-down-a-lot', 'slow-down-a-little', 'use-more'])
  })

  test('running out is no reason to slow down where what is saved now is lost at a reset before that', () => {
    // 90% gone in 6.5 days: the 10% left go in 17 hours, 5 hours after the reset gave a whole week more.
    assert.equal(advice(week(10, 0.5)), 'on-pace')
    // A faster one runs out within the next week, which saving now does nothing for.
    assert.doesNotMatch(advice(week(60, 0.5), week(100, 6.9, 1)), /^slow/)
  })

  test('accounts count together, each by its capacity: a big one with room makes up for a small one that runs out', () => {
    assert.equal(advice(week(5, 5, 1)), 'slow-down-a-lot')
    assert.equal(advice(week(5, 5, 1), week(63, 4)), 'on-pace')
    assert.equal(advice(week(5, 5), week(63, 4, 1)), 'slow-down-a-lot')
  })

  test('a week just begun is no pace yet: one session after the reset does not read as a week at that speed', () => {
    assert.match(advice(week(98, 6.98)), /^(on-pace|slow-down-a-little)$/)
  })

  test('what is lost at a reset past five days counts less and less: there is still time to use it', () => {
    // The same 5% used on the week's first day: nothing to say yet hours after the reset, room for more a day later.
    assert.deepEqual([6.95, 6].map(days => advice(week(95, days))), ['on-pace', 'use-more'])
  })

  test('a month counts with its share of the 7 days', () => {
    // An even pace, whatever the day of the month.
    assert.deepEqual([25, 15, 8].map(days => advice(month((days / 30) * 100 + 1, days))), ['on-pace', 'on-pace', 'on-pace'])
    assert.equal(advice(month(20, 20)), 'slow-down-a-lot')
    assert.equal(advice(month(60, 3)), 'use-more')
  })

  test('nothing used yet, and no reset said', () => {
    assert.equal(advice({ capacity: 1, percentUsed: 0, lasts: WEEK }), 'on-pace')
    assert.equal(advice(week(100, 2)), 'use-more')
  })
})

describe('how much would be left on pace (#3410)', () => {
  test('one account: as much of it as of its week, or month, is still to go, however fast it is used', () => {
    for (const left of [1, 35, 49, 51, 80, 100]) close(leftOnPace(week(left, 3.5)), 50)
    // 41% used on the first day: at that speed more than a full bar is needed, but on pace 6 days of 7 would be left.
    close(leftOnPace(week(59, 6)), (100 * 6) / 7)
    close(leftOnPace(month(50, 12)), 40)
  })

  test('several accounts: each by its capacity', () => {
    close(leftOnPace(week(35, 3, 20), week(70, 5, 5)), (100 * (20 * 3 + 5 * 5)) / (25 * 7))
  })

  test('nothing used yet, and no reset said: all of it', () => {
    assert.equal(leftOnPace({ capacity: 1, percentUsed: 0, lasts: WEEK }), 100)
  })

  test('more than there is only where the advice is to slow down, and less only where it is not', () => {
    for (let left = 0; left <= 100; left += 5)
      for (const days of [0.2, 1, 3, 5, 6.5, 6.95])
        for (const others of [[], [week(60, 2, 5)], [week(50, 6)]]) {
          const accounts = [week(left, days), ...others]
          const pace = paceFor(accounts, NOW)
          const over = pace.leftOnPace - leftOf(accounts)
          if (pace.advice.startsWith('slow-down')) assert.ok(over >= 0)
          else assert.ok(over <= 0)
        }
  })
})

describe('how far it is among the paces with the same advice', () => {
  const within = (...accounts: CountedAccount[]) => paceFor(accounts, NOW).within

  test('from the slowest to the fastest, a faster one always further', () => {
    for (const lefts of [[100, 90, 80, 60, 56], [52, 51.5, 51], [49, 45, 40, 30], [28, 25, 21]]) {
      const all = lefts.map(left => within(week(left, 3.5)))
      assert.deepEqual(all, [...all].sort((a, b) => a - b))
      assert.equal(new Set(all).size, all.length)
      assert.equal(new Set(lefts.map(left => advice(week(left, 3.5)).replace(/-(a-bit-)?more$/, ''))).size, 1)
    }
    assert.equal(within(week(100, 3.5)), 0)
    assert.equal(within(week(1, 3.5)), 1)
  })

  test('0 to 1, whatever the accounts', () => {
    for (let left = 0; left <= 100; left += 5)
      for (const days of [0.2, 1, 3, 5, 6.95]) {
        const far = within(week(left, days), week(60, 2, 5))
        assert.ok(far >= 0)
        assert.ok(far <= 1)
      }
  })
})

test('what is left together, each account by its capacity', () => {
  close(leftOf([week(50, 3, 20), week(100, 3, 5)]), 60)
  close(leftOf([week(0, 3, 20), month(100, 3, 20)]), 50)
})
