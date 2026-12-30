import type { Hour } from './history.js'

// The past months, a day each, for the page's graphs.

/** A day: by this computer's clock. */
export interface Day {
  /** `2026-12-30`. */
  day: string
  /** The most agents at work at once: from their logs, before anything was measured. */
  atOnce: number
  /** What was measured while agents were at work, as shares, 0 to 1; none on a day nothing was. */
  measured?: { short: number; agents: number; other: number }
}

/** The day a moment is in, by this computer's clock. */
export function dayOf(at: number): string {
  const date = new Date(at)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}

/** The day after `day`. */
export function nextDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  // Noon: no clock change moves it to another day.
  return dayOf(new Date(year!, month! - 1, date! + 1, 12).getTime())
}

/** Every day from the first with an agent at work to today, also those with none. */
export function daysOf(hours: readonly Hour[], earlier: Readonly<Record<string, number>>, now: number): Day[] {
  const measured = new Map<string, Hour[]>()
  for (const hour of hours) {
    const day = dayOf(Date.parse(hour.at))
    measured.set(day, [...(measured.get(day) ?? []), hour])
  }
  const today = dayOf(now)
  const first = [...measured.keys(), ...Object.keys(earlier)].sort()[0] ?? today
  const days: Day[] = []
  for (let day = first; day <= today; day = nextDay(day)) {
    const its = measured.get(day) ?? []
    const minutes = its.reduce((sum, hour) => sum + hour.minutes, 0)
    const share = (of: (hour: Hour) => number): number => its.reduce((sum, hour) => sum + of(hour), 0) / minutes
    days.push({
      day,
      atOnce: Math.max(earlier[day] ?? 0, ...its.map(hour => hour.atOnce)),
      ...(minutes > 0 ? { measured: { short: share(hour => hour.short), agents: share(hour => hour.agents * hour.minutes), other: share(hour => hour.other * hour.minutes) } } : {}),
    })
  }
  return days
}
