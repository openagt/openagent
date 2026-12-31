import { describe, expect, test } from 'vitest'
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
const speed = (...accounts: CountedAccount[]) => paceFor(accounts, NOW).speed

describe('what to do about the pace', () => {
  test('from far too fast to far too slow, halfway through the week', () => {
    expect([15, 35, 49, 51, 57, 80].map(left => advice(week(left, 3.5)))).toEqual(['slow-down-a-lot', 'slow-down-a-little', 'slow-down-a-little', 'on-pace', 'use-a-bit-more', 'use-more'])
  })

  test('how much is left does not say it alone: the same share is too little long before the reset, and too much right before it', () => {
    expect([5, 3, 1].map(days => advice(week(39, days)))).toEqual(['slow-down-a-lot', 'slow-down-a-little', 'use-more'])
  })

  test('running out is no reason to slow down where what is saved now is lost at a reset before that', () => {
    // 90% gone in 6.5 days: the 10% left go in 17 hours, 5 hours after the reset gave a whole week more.
    expect(advice(week(10, 0.5))).toBe('on-pace')
    // A faster one runs out within the next week, which saving now does nothing for.
    expect(advice(week(60, 0.5), week(100, 6.9, 1))).not.toMatch(/^slow/)
  })

  test('accounts count together, each by its capacity: a big one with room makes up for a small one that runs out', () => {
    expect(advice(week(5, 5, 1))).toBe('slow-down-a-lot')
    expect(advice(week(5, 5, 1), week(63, 4))).toBe('on-pace')
    expect(advice(week(5, 5), week(63, 4, 1))).toBe('slow-down-a-lot')
  })

  test('a week just begun is no pace yet: one session after the reset does not read as a week at that speed', () => {
    expect(advice(week(98, 6.98))).toMatch(/^(on-pace|slow-down-a-little)$/)
  })

  test('what is lost at a reset past five days counts less and less: there is still time to use it', () => {
    // The same 5% used on the week's first day: nothing to say yet hours after the reset, room for more a day later.
    expect([6.95, 6].map(days => advice(week(95, days)))).toEqual(['on-pace', 'use-more'])
  })

  test('a month counts with its share of the 7 days', () => {
    // An even pace, whatever the day of the month.
    expect([25, 15, 8].map(days => advice(month((days / 30) * 100 + 1, days)))).toEqual(['on-pace', 'on-pace', 'on-pace'])
    expect(advice(month(20, 20))).toBe('slow-down-a-lot')
    expect(advice(month(60, 3))).toBe('use-more')
  })

  test('nothing used yet, and no reset said', () => {
    expect(advice({ capacity: 1, percentUsed: 0, lasts: WEEK })).toBe('on-pace')
    expect(advice(week(100, 2))).toBe('use-more')
  })
})

describe('how fast, beside the fastest pace that lasts', () => {
  test('one account halfway through its week: what is used over what is left', () => {
    for (const left of [35, 49, 51, 80]) expect(speed(week(left, 3.5))).toBeCloseTo((100 - left) / left)
    expect(speed(week(100, 3.5))).toBe(0)
  })

  test('several accounts: too fast for what is left until the first of them resets', () => {
    // 65 % of a 20 in 4 days and 30 % of a 5 in 2: 4 a day, where 10.5 are left for 3 days.
    expect(speed(week(35, 3, 20), week(70, 5, 5))).toBeCloseTo(4 / (10.5 / 3))
  })

  test('over 1 only where the advice is to slow down', () => {
    // They would run out some day this week, but what is saved now is lost at the big one's reset, in two hours.
    expect(paceFor([week(2, 0.1), week(5, 3, 1)], NOW)).toMatchObject({ advice: 'on-pace', speed: 1 })
    for (let left = 2; left < 100; left += 7)
      for (const days of [0.2, 1, 3, 5, 6.5]) {
        const pace = paceFor([week(left, days), week(60, 2, 5)], NOW)
        expect(pace.speed > 1).toBe(pace.advice.startsWith('slow-down'))
      }
  })
})

describe('how far it is among the paces with the same advice', () => {
  const within = (...accounts: CountedAccount[]) => paceFor(accounts, NOW).within

  test('from the slowest to the fastest, a faster one always further', () => {
    for (const lefts of [[100, 90, 80, 60, 56], [52, 51.5, 51], [49, 45, 40, 30], [28, 25, 21]]) {
      const all = lefts.map(left => within(week(left, 3.5)))
      expect(all).toEqual([...all].sort((a, b) => a - b))
      expect(new Set(all).size).toBe(all.length)
      expect(new Set(lefts.map(left => advice(week(left, 3.5)).replace(/-(a-bit-)?more$/, ''))).size).toBe(1)
    }
    expect(within(week(100, 3.5))).toBe(0)
    expect(within(week(1, 3.5))).toBe(1)
  })

  test('0 to 1, whatever the accounts', () => {
    for (let left = 0; left <= 100; left += 5)
      for (const days of [0.2, 1, 3, 5, 6.95]) {
        const far = within(week(left, days), week(60, 2, 5))
        expect(far).toBeGreaterThanOrEqual(0)
        expect(far).toBeLessThanOrEqual(1)
      }
  })
})

test('what is left together, each account by its capacity', () => {
  expect(leftOf([week(50, 3, 20), week(100, 3, 5)])).toBeCloseTo(60)
  expect(leftOf([week(0, 3, 20), month(100, 3, 20)])).toBeCloseTo(50)
})
