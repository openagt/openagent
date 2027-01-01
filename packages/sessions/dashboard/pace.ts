import { boundaryFromResetsAt } from '@openagt/agent-driver/browser'
import { formatDuration } from '@openagt/ui/module'

// How an account's week is going, against an even pace through it: the same share of the week's
// usage limit each day, all of it gone just as the week resets (#960).

/** Percentage points either side of an even pace that still count as "on pace": a band, as spending exactly on pace still drifts a little from one reading to the next. */
const NEAR_BAND = 5

/**
 * How a week that resets at `resetsAt`, `percentUsed` of it gone, is going now, in a word or two: "on
 * pace" near an even pace, else how far over or under it, as time of the week, "2d under pace": a
 * share of the week says little of whether today's pace is kept.
 */
export function paceWords(percentUsed: number, resetsAt: number, now: number): string {
  const { percent, startsAt } = boundaryFromResetsAt(resetsAt, now)
  const over = percentUsed - percent
  if (Math.abs(over) <= NEAR_BAND) return 'on pace'
  return `${formatDuration((Math.abs(over) / 100) * (resetsAt - startsAt))} ${over > 0 ? 'over' : 'under'} pace`
}
