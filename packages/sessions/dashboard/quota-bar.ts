// The usage bar's own arithmetic (#960), kept out of the component so it can be tested without a
// DOM and read without React. Everything here is about *drawing* the week; where the boundary sits
// and what it gates is OpenAgent's (`quota-boundary.ts`), and this never re-derives it.

/** Percentage points either side of the boundary that still count as "on pace": a band, as spending exactly on pace still drifts a little from one reading to the next. */
const NEAR_BAND = 5

/** Whether consumption is about where an even pace through the week has it. */
export function onPace(percentUsed: number, boundaryPercent: number): boolean {
  return Math.abs(percentUsed - boundaryPercent) <= NEAR_BAND
}

/**
 * A day, as a share of the week (#960 Edit): how far above the boundary the limit has to drift
 * before it's worth flagging as eager rather than merely past it. The limit already rests half a
 * day ahead by default, so a knob a few points past the boundary is the normal state — only one
 * that clears a whole day's worth of pace is asking for faster-than-the-week on purpose.
 */
export const ONE_DAY_PERCENT = 100 / 7

/**
 * Where the automatic-consumption limit sits, given the boundary and the user's offset.
 *
 * The daemon computes this too, and its answer is the one that gates the work. This exists so the
 * panel can draw the line the instant the slider moves, rather than a poll later: the drawn line
 * would otherwise trail the control by up to thirty seconds, which reads as a broken slider.
 */
export function limitPercent(boundaryPercent: number, offset: number): number {
  return Math.min(Math.max(boundaryPercent + offset, 0), 100)
}

/**
 * How far ahead of or behind the boundary's own pace consumption is, as a signed duration within
 * the week (#960 Edit): positive is ahead (over-consuming), negative is behind (under-consuming).
 * "53% used" read as a share of the *week* told a viewer almost nothing about whether today's pace
 * was being kept; a duration ("2h", "1d") says exactly how much of the week that gap actually is.
 */
export function paceDeviationMs(percentUsed: number, boundaryPercent: number, weekMs: number): number {
  return ((percentUsed - boundaryPercent) / 100) * weekMs
}

/**
 * What has been consumed, as quota *time* rather than a share (#1367): 53% of a seven-day week is
 * three and a half days' worth of allowance.
 *
 * The same unit the pace figure beside it already uses, which is the point — "53%" and "2h ahead"
 * are two scales in one line, and a reader converting between them in their head is doing the
 * panel's job. Clamped, because a window that reports over 100% used has spent its week, not more
 * than one.
 */
export function consumedQuotaMs(percentUsed: number, weekMs: number): number {
  return (Math.min(Math.max(percentUsed, 0), 100) / 100) * weekMs
}

/**
 * Consumption against the pro-rata allowance elapsed so far (#1367), as a percentage: 100 is
 * exactly on pace, 118 is spending at nearly a fifth above it.
 *
 * The bar's own figure is a share of the *week*, which answers "how much is left" and not "is
 * today's rate sustainable" — the question the panel exists for, since the pro-rata line is what
 * actually parks unattended work.
 *
 * `undefined` at the very start of the week, where the allowance so far is zero: every amount is
 * infinitely above nothing, and "∞% of pace" for the first minutes of a Monday is noise rather
 * than a reading.
 */
export function paceSharePercent(percentUsed: number, boundaryPercent: number): number | undefined {
  if (boundaryPercent <= 0) return undefined
  return (percentUsed / boundaryPercent) * 100
}
