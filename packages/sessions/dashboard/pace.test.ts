import { expect, test } from 'vitest'
import { paceWords } from './pace.js'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-30T12:00:00Z')

/** A week half gone, `used` percent of its usage limit spent. */
const halfway = (used: number) => paceWords(used, NOW + 3.5 * DAY, NOW)

// A band, so an account spending exactly as intended does not flicker for the ordinary jitter of readings.
test('on pace is within five points of an even pace, either side', () => {
  expect([45, 50, 55].map(halfway)).toEqual(['on pace', 'on pace', 'on pace'])
})

test('further off, it is said as time of the week, over or under', () => {
  expect(halfway(50 + 100 / 7 + 1)).toBe('1d over pace')
  expect(halfway(50 - 200 / 7 - 1)).toBe('2d under pace')
  expect(halfway(40)).toBe('16h under pace')
})
