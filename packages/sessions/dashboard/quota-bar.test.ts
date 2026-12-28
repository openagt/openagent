import { describe, expect, test } from 'vitest'
import { onPace, paceDeviationMs, consumedQuotaMs, paceSharePercent } from './quota-bar.js'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

// A band, so an account spending exactly as intended does not flicker for the ordinary jitter of readings.
test('on pace is within five points of the boundary, either side', () => {
  expect([10, 38, 43, 48, 49].map(used => onPace(used, 43))).toEqual([false, true, true, true, false])
})

describe('paceDeviationMs', () => {
  // A signed duration within the week — positive ahead (over-consuming), negative behind
  // (under-consuming) — so a viewer reads "2h" or "1d" instead of a percentage of the week that
  // says nothing about whether today's pace was kept.
  test('reads zero exactly on the boundary\'s pace', () => {
    expect(paceDeviationMs(57, 57, WEEK_MS)).toBe(0)
  })

  test('reads positive when ahead of pace, in real time within the week', () => {
    // A seventh of the week ahead is exactly one day.
    expect(paceDeviationMs(100 / 7 + 20, 20, WEEK_MS)).toBeCloseTo(WEEK_MS / 7, 5)
  })

  test('reads negative when behind pace', () => {
    // Two sevenths of the week behind is two days, the other way.
    expect(paceDeviationMs(20 - (2 * 100) / 7, 20, WEEK_MS)).toBeCloseTo((-2 * WEEK_MS) / 7, 5)
  })
})

describe('consumedQuotaMs (#1367)', () => {
  // Consumption as quota *time*, so it shares a unit with the pace figure beside it rather than
  // asking a reader to convert a percentage of the week in their head.
  test('a share of the week becomes that much of the week', () => {
    expect(consumedQuotaMs(50, WEEK_MS)).toBe(WEEK_MS / 2)
    expect(consumedQuotaMs(100 / 7, WEEK_MS)).toBeCloseTo(WEEK_MS / 7, 5)
  })

  test('nothing used is no time consumed', () => {
    expect(consumedQuotaMs(0, WEEK_MS)).toBe(0)
  })

  test('a window reporting past full has spent its week, not more than one', () => {
    expect(consumedQuotaMs(130, WEEK_MS)).toBe(WEEK_MS)
    expect(consumedQuotaMs(-5, WEEK_MS)).toBe(0)
  })
})

describe('paceSharePercent (#1367)', () => {
  // Against the allowance elapsed so far, not against the week: "how much is left" and "is this
  // rate sustainable" are different questions, and the pro-rata line is the one that parks work.
  test('exactly on pace reads 100', () => {
    expect(paceSharePercent(57, 57)).toBe(100)
  })

  test('above and below pace read either side of it', () => {
    expect(paceSharePercent(60, 50)).toBe(120)
    expect(paceSharePercent(25, 50)).toBe(50)
  })

  test('no allowance elapsed yet is no reading, rather than infinite over-consumption', () => {
    // The first minutes of the week: every amount is infinitely above nothing.
    expect(paceSharePercent(3, 0)).toBeUndefined()
    expect(paceSharePercent(0, 0)).toBeUndefined()
  })
})
