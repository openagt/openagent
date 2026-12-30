import { defineSetting } from '@openagt/plugins'

// What Cleanup deletes on this computer, as its Settings entry sets it.

/** How many days a session is not used before what can be rebuilt in its folder is deleted. */
export const REBUILDABLE_DAYS = 14

/** The months a person may set for whole session folders: more than the days of what can be rebuilt, which goes first. */
export const WHOLE_MONTHS_LEAST = 1
export const WHOLE_MONTHS_MOST = 120

/** The days a month counts as: its most, so a folder never goes before its months are over. */
export const MONTH_DAYS = 31

export const isWholeMonths = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= WHOLE_MONTHS_LEAST && (value as number) <= WHOLE_MONTHS_MOST

const bool = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined)

/** Whether what can be rebuilt is deleted: `node_modules` and build folders. */
export const REBUILDABLE = defineSetting<boolean>({ key: 'cleanup.rebuildable', scope: 'computer', default: true, parse: bool })

/** Whether whole session folders are deleted, for good: off until a person switches it on. */
export const WHOLE = defineSetting<boolean>({ key: 'cleanup.whole', scope: 'computer', default: false, parse: bool })

/** After how many months a session is not used its whole folder is deleted. */
export const WHOLE_MONTHS = defineSetting<number>({ key: 'cleanup.wholeMonths', scope: 'computer', default: 3, parse: value => (isWholeMonths(value) ? value : undefined) })
