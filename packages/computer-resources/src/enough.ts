import type { Hour } from './history.js'

// Whether this computer is powerful enough for its agents, by what was measured while they were at work.

/** How many days back it is judged by. */
export const DAYS = 30
const DAY_MS = 24 * 60 * 60_000
/** Short of CPU or memory more than this share of the time its agents were at work, a computer is not powerful enough (Rom's pick on #3340). */
export const TOO_OFTEN = 0.1
/** With fewer minutes than this with an agent at work, nothing is said yet. */
export const LEAST_MINUTES = 60

export interface Verdict {
  /** Whether the computer is powerful enough; none while too little was measured. */
  enough?: boolean
  /** The start of what it is judged by, ISO, where that is not all of the last 30 days: when measuring began. */
  since?: string
  /** The shares of the time its agents were at work in which it was short of CPU, of memory, and of either: 0 to 1. */
  cpuShort: number
  memoryShort: number
  short: number
}

export function verdictOf(hours: readonly Hour[], now: number): Verdict {
  const from = now - DAYS * DAY_MS
  const judged = hours.filter(hour => Date.parse(hour.at) >= from)
  const sum = (of: (hour: Hour) => number): number => judged.reduce((all, hour) => all + of(hour), 0)
  const minutes = sum(hour => hour.minutes)
  const share = (short: number): number => (minutes === 0 ? 0 : short / minutes)
  const short = share(sum(hour => hour.short))
  const first = hours[0]
  return {
    ...(minutes >= LEAST_MINUTES ? { enough: short <= TOO_OFTEN } : {}),
    ...(first !== undefined && Date.parse(first.at) >= from ? { since: first.at } : {}),
    cpuShort: share(sum(hour => hour.cpuShort)),
    memoryShort: share(sum(hour => hour.memoryShort)),
    short,
  }
}
