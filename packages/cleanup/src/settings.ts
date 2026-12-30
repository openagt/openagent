import { defineSetting, type Settings } from '@openagt/plugins'

// What Cleanup deletes on this computer, and after how long, as its Settings entry sets it.

/** The most a person may set for each period; the least is 1. */
export const DAYS_MOST = 3650
export const MONTHS_MOST = 120

/** The days a month counts as: its most, so a folder never goes before its months are over. */
export const MONTH_DAYS = 31

/** Whether a period is one a person may set: a whole number, from 1 to `most`. */
export const isPeriod = (value: unknown, most: number): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= most

/** The kinds of what Cleanup deletes, each on or off. */
export interface Kinds {
  rebuildable: boolean
  whole: boolean
  entire: boolean
}

/** The kinds that are on, of those a person switched on: each deletes all that the one before it does, and more, so it is on only while that one is. */
export const kindsOn = ({ rebuildable, whole, entire }: Kinds): Kinds => ({ rebuildable, whole: rebuildable && whole, entire: rebuildable && whole && entire })

const bool = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined)

/** Whether what can be rebuilt is deleted: `node_modules` and build folders. */
export const REBUILDABLE = defineSetting<boolean>({ key: 'cleanup.rebuildable', scope: 'computer', default: true, parse: bool })

/** After how many days a session is not used what can be rebuilt in its folder is deleted. */
export const REBUILDABLE_DAYS = defineSetting<number>({ key: 'cleanup.rebuildableDays', scope: 'computer', default: 14, parse: value => (isPeriod(value, DAYS_MOST) ? value : undefined) })

/** Whether whole session folders are deleted, for good: off until a person switches it on ({@link kindsOn}). */
export const WHOLE = defineSetting<boolean>({ key: 'cleanup.whole', scope: 'computer', default: false, parse: bool })

const months = (value: unknown): number | undefined => (isPeriod(value, MONTHS_MOST) ? value : undefined)

/** After how many months a session is not used its whole folder is deleted. */
export const WHOLE_MONTHS = defineSetting<number>({ key: 'cleanup.wholeMonths', scope: 'computer', default: 3, parse: months })

/** Whether entire sessions are deleted, for good, their logs with them: off until a person switches it on ({@link kindsOn}). */
export const ENTIRE = defineSetting<boolean>({ key: 'cleanup.entire', scope: 'computer', default: false, parse: bool })

/** After how many months a session is not used it is deleted. */
export const ENTIRE_MONTHS = defineSetting<number>({ key: 'cleanup.entireMonths', scope: 'computer', default: 12, parse: months })

/** The kinds that are on, on this computer. */
export async function readKinds(settings: Pick<Settings, 'get'>): Promise<Kinds> {
  const [rebuildable, whole, entire] = await Promise.all([settings.get(REBUILDABLE), settings.get(WHOLE), settings.get(ENTIRE)])
  return kindsOn({ rebuildable, whole, entire })
}
