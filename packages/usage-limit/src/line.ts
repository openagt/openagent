import { defineSetting } from '@openagt/plugins'

// The line, as days from an even pace, which spends the same share of an account's week each day: a
// person sets it in half days, and it is kept and measured in percentage points of the week.

/** A day of a week's allowance, in percentage points. */
const DAY_POINTS = 100 / 7

/** How far either side of an even pace the line reaches, in days: half a week (#960). */
export const MAX_DAYS = 3.5

/** The line's days from an even pace, in half days: behind it below 0, ahead of it above. */
export function daysOf(points: number): number {
  return Math.round((points / DAY_POINTS) * 2) / 2
}

/** The same line in percentage points. */
export function pointsOf(days: number): number {
  return days * DAY_POINTS
}

/** How much of an account's week automations may have used once `elapsed` percent of it has gone by, 0-100, `offset` points from an even pace the line. */
export function limitAt(elapsed: number, offset: number): number {
  return Math.min(Math.max(elapsed + offset, 0), 100)
}

/** What the line keeps for the person by the end of an account's week, in words: "At least 14% of each week", "Nothing in the last ½ day of the week". */
export function keptWords(days: number): string {
  if (days < 0) return `At least ${Math.round(pointsOf(-days))}% of each week`
  if (days === 0) return 'Nothing by the end of the week'
  const whole = Math.floor(days)
  const number = `${whole === 0 ? '' : whole}${days === whole ? '' : '½'}`
  return `Nothing in the last ${days === 1 ? 'day' : `${number} day${days > 1 ? 's' : ''}`} of the week`
}

/**
 * Where automations stop on every account of this computer: how far from an even pace through an
 * account's week a session an automation starts by itself may still start on it, in percentage points,
 * a whole number of half days within {@link MAX_DAYS} either way; half a day ahead until it is
 * moved. One line for the computer, whoever's account it is and whoever the session is for. A number
 * that is not one reads as unset.
 */
export const LINE = defineSetting<number>({
  key: 'usage-limit.line',
  scope: 'computer',
  default: pointsOf(0.5),
  parse: value => (typeof value === 'number' && Number.isFinite(value) ? pointsOf(Math.min(Math.max(daysOf(value), -MAX_DAYS), MAX_DAYS)) : undefined),
})
