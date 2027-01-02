import { USAGE_WEEK_MS, type DriverAccountUsageWindow, type UsageWindow } from '@openagt/agent-driver/browser'
import { USAGE_UNREAD, usageBoundaryStatus, usageHeadroom } from './usage-boundary.js'

// One account against the line, by its windows as its agent reads them now.

/** How long each of the windows a reading names lasts, a week where it says no other: one past its reset has begun again. */
const LASTS: Record<string, number> = { five_hour: 5 * 60 * 60_000, thirty_day: 30 * 24 * 60 * 60_000 }

/** An account's windows as the boundary reads them; one whose reset has passed is empty again, until its next. */
export function accountWindows(windows: readonly UsageWindow[], now: number): DriverAccountUsageWindow[] {
  return windows.map(({ window, percentUsed, resetsAt }) => {
    if (resetsAt === undefined) return { ...labelled(window), percentUsed }
    const lasts = LASTS[window] ?? USAGE_WEEK_MS
    let next = resetsAt
    while (next <= now) next += lasts
    return { ...labelled(window), percentUsed: next === resetsAt ? percentUsed : 0, resetsAt: next }
  })
}

/**
 * A reading's window by the words a person knows it by: `seven_day_opus` is the Opus week.
 * Codex's 30-day window is no week: the boundary paces a week's allowance over its seven days, and
 * a month measured against it would stand down three weeks in four. It is gated only when full.
 */
function labelled(window: string): Pick<DriverAccountUsageWindow, 'label' | 'kind'> {
  if (window === 'five_hour') return { label: 'Current session', kind: 'session' }
  if (window === 'seven_day') return { label: 'Current week (all models)', kind: 'week' }
  if (window === 'thirty_day') return { label: 'Current month', kind: 'unknown' }
  const model = /^seven_day_(.+)$/.exec(window)?.[1]
  if (model) return { label: `Current week (${model[0]!.toUpperCase()}${model.slice(1)})`, kind: 'week-model' }
  return { label: window, kind: 'unknown' }
}

/**
 * Why unattended work does not go on an account now, `offset` points from its boundary the line;
 * nothing where it has room. `windows` is its reading: with none there is no telling. One with no
 * week (a plan with only a month) has room until a window is full.
 */
export function whyNotOn(windows: readonly UsageWindow[] | undefined, { now, model, offset }: { now: number; model?: string; offset: number }): string | undefined {
  if (windows === undefined) return USAGE_UNREAD
  const current = accountWindows(windows, now)
  if (!current.some(w => w.kind === 'week')) {
    const full = current.find(w => w.kind !== 'week-model' && w.percentUsed >= 100)
    return full && `${full.label} is used up`
  }
  const headroom = usageHeadroom(usageBoundaryStatus({ windows: current, now, ...(model !== undefined ? { model } : {}), limitOffset: offset }))
  return headroom.start ? undefined : headroom.reason
}

/** Where automations stand on an account, as Settings › Usage limit says it. */
export type Standing =
  /** They can start on it until only the `kept` percent of its week is left; with no `kept`, it has no week: until its month is used up. */
  | { state: 'open'; kept?: number }
  /** Only what is kept for the person is left, `kept` percent of its week: they wait until `until`, epoch ms, when less than what is left is kept, if nothing more is used. */
  | { state: 'waits'; kept: number; until: number }
  /** Nothing of it is left, for anyone, until `resetsAt`, when the reading said. */
  | { state: 'used-up'; resetsAt?: number }
  /** Its usage cannot be told, so nothing starts on it. */
  | { state: 'unread' }

/**
 * Where automations stand on an account now, `offset` points from its boundary the line: the answer
 * of {@link whyNotOn} for a model with no week of its own, with where the line is and when it opens.
 */
export function standingOn(windows: readonly UsageWindow[] | undefined, { now, offset }: { now: number; offset: number }): Standing {
  if (windows === undefined) return { state: 'unread' }
  const current = accountWindows(windows, now)
  const week = current.find(w => w.kind === 'week')
  const full = week === undefined ? current.find(w => w.kind !== 'week-model' && w.percentUsed >= 100) : week.percentUsed >= 100 ? week : undefined
  if (full) return { state: 'used-up', ...(full.resetsAt !== undefined ? { resetsAt: full.resetsAt } : {}) }
  if (week === undefined) return { state: 'open' }
  const status = usageBoundaryStatus({ windows: current, now, limitOffset: offset })
  if (status === undefined) return { state: 'unread' }
  const { boundary, limit, reached } = status
  const kept = 100 - limit.percent
  if (!reached) return { state: 'open', kept }
  // The line gets there once an even pace has spent as much as is used, less the line's offset; past the week's end, in the next one, with nothing used.
  const even = week.percentUsed - offset
  const [from, share] = even < 100 ? [boundary.startsAt, even] : [boundary.resetsAt, -offset]
  return { state: 'waits', kept, until: from + (share / 100) * USAGE_WEEK_MS }
}
