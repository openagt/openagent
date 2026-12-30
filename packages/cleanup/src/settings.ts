import { defineSetting } from '@openagt/plugins'

// What Cleanup deletes on this computer, and after how long, as its Settings entry sets it.

/** The most a person may set for each period; the least is 1. */
export const DAYS_MOST = 3650
export const MONTHS_MOST = 120

/** The days a month counts as: its most, so a folder never goes before its months are over. */
export const MONTH_DAYS = 31

/** Whether a period is one a person may set: a whole number, from 1 to `most`. */
export const isPeriod = (value: unknown, most: number): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= most

/**
 * How much of an unused session Cleanup deletes, each level all of the ones before it too: what can be rebuilt in its
 * folder (`node_modules` and build folders), its whole folder, and the entire session, its logs with it.
 */
export const LEVELS = ['nothing', 'rebuildable', 'whole', 'entire'] as const
export type Level = (typeof LEVELS)[number]

/** Whether what `part` names is deleted at `level`. */
export const reaches = (level: Level, part: Level): boolean => LEVELS.indexOf(level) >= LEVELS.indexOf(part)

/** How much is deleted: nothing that loses work until a person picks more. */
export const LEVEL = defineSetting<Level>({ key: 'cleanup.level', scope: 'computer', default: 'rebuildable', parse: value => LEVELS.find(level => level === value) })

/** After how many days a session is not used what can be rebuilt in its folder is deleted. */
export const REBUILDABLE_DAYS = defineSetting<number>({ key: 'cleanup.rebuildableDays', scope: 'computer', default: 14, parse: value => (isPeriod(value, DAYS_MOST) ? value : undefined) })

const months = (value: unknown): number | undefined => (isPeriod(value, MONTHS_MOST) ? value : undefined)

/** After how many months a session is not used its whole folder is deleted. */
export const WHOLE_MONTHS = defineSetting<number>({ key: 'cleanup.wholeMonths', scope: 'computer', default: 3, parse: months })

/** After how many months a session is not used it is deleted. */
export const ENTIRE_MONTHS = defineSetting<number>({ key: 'cleanup.entireMonths', scope: 'computer', default: 12, parse: months })
