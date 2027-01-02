// Whether to use the agent providers more or less than now, so that their usage limits are neither
// reached early nor left unused (#3361): the next 7 days forecast at the pace of the accounts' current weeks. How much
// is left does not say it alone: 39% left is too little five days before the week resets, and too
// much a day before.

/** From using too much to using too little. */
export type Advice = 'slow-down-a-lot' | 'slow-down-a-little' | 'on-pace' | 'use-a-bit-more' | 'use-more'

/** The advice in words, as the speedometer says it. */
export const ADVICE_WORDS: Readonly<Record<Advice, string>> = {
  'slow-down-a-lot': 'Slow down a lot',
  'slow-down-a-little': 'Slow down a little',
  'on-pace': 'On pace',
  'use-a-bit-more': 'Use a bit more',
  'use-more': 'Use more',
}

/** An account as the forecast counts it, by its longest limit: its week, or its month. */
export interface CountedAccount {
  /** How much its plan lets it use in a week, beside the other accounts' (`Plan.capacity`). */
  capacity: number
  /** How much of the limit is gone, 0-100. */
  percentUsed: number
  /** How long the limit lasts from one reset to the next, ms. */
  lasts: number
  /** When it resets, epoch ms, where its reading said. */
  resetsAt?: number
  /** Until when it can take no session, epoch ms: a limit of it is used up. */
  outUntil?: number
}

const HOUR_MS = 60 * 60_000
/** The hours forecast. */
const WEEK = 7 * 24
/** What is lost at a reset counts in full up to here, then less and less until the 7 days end: there is still time to use it, and the advice does not jump as a reset comes in sight. */
const LOST_IN_FULL = 5 * 24
/** The fewest hours a pace is taken over: minutes after a reset, one session would read as a week's pace. */
const PACE_OVER = 24
/** The share of all the accounts' week that may be lost unspent and still be "on pace". */
const LOST_FEW = 0.05
/** How many times the pace that lasts is "a lot" too fast. */
const A_LOT = 2.5
/** How many times faster there must be room to go for "use more" rather than "a bit more". */
const ROOM = 1.5

const share = (percentUsed: number): number => Math.min(Math.max(percentUsed, 0), 100) / 100

/** How much of the accounts' usage limits is left together, 0-100, each counted by its plan's capacity. */
export function leftOf(accounts: readonly CountedAccount[]): number {
  return (100 * sum(accounts, account => account.capacity * (1 - share(account.percentUsed)))) / sum(accounts, account => account.capacity)
}

/** How long until an account's limit resets, ms; one with no reset said, or a past one, has all of it to go. */
const toGo = ({ lasts, resetsAt }: CountedAccount, now: number): number => (resetsAt !== undefined && resetsAt > now ? resetsAt - now : lasts)

/** How much of the accounts' usage limits would be left together, 0-100, had each been used evenly since its last reset. */
const evenlyLeftOf = (accounts: readonly CountedAccount[], now: number): number => leftOf(accounts.map(account => ({ ...account, percentUsed: 100 * (1 - toGo(account, now) / account.lasts) })))

const sum = <T>(of: readonly T[], value: (one: T) => number): number => of.reduce((total, one) => total + value(one), 0)

/** What an account can still be used for in the 7 days, in weeks of a plan of capacity 1; its times in hours from now. */
interface LimitLeft {
  left: number
  resetsIn: number
  /** What it has again once it resets. */
  after: number
}

/**
 * What is left of an account's usage limit over the 7 days. A month counts with its share of them: of what is left of it,
 * where it resets after them, and of the next month, where it resets within them.
 */
function limitLeftOf(account: CountedAccount, now: number): LimitLeft {
  const { capacity, percentUsed, lasts } = account
  const period = lasts / HOUR_MS
  const left = capacity * (period / WEEK) * (1 - share(percentUsed))
  const resetsIn = toGo(account, now) / HOUR_MS
  if (resetsIn > WEEK) return { left: (left * WEEK) / resetsIn, resetsIn: Infinity, after: 0 }
  return { left, resetsIn, after: period > WEEK ? (capacity * (WEEK - resetsIn)) / WEEK : capacity }
}

/** How much of an account was used an hour since its current week, or month, began. */
function paceOf({ capacity, percentUsed, lasts, resetsAt }: CountedAccount, now: number): number {
  if (resetsAt === undefined || resetsAt <= now) return 0
  const period = lasts / HOUR_MS
  return (capacity * (period / WEEK) * share(percentUsed)) / Math.max(PACE_OVER, period - (resetsAt - now) / HOUR_MS)
}

/**
 * The 7 days at `pace`, nothing used in the first `idle` hours: how much there was nothing left for
 * (`short`), and how much was lost unspent at resets (`lost`). What resets soonest is used first.
 */
function forecast(limits: readonly LimitLeft[], pace: number, idle = 0): { short: number; lost: number } {
  const running = limits.map(limit => ({ ...limit }))
  const times = [...new Set([idle, WEEK, ...limits.map(limit => limit.resetsIn)])].filter(time => time > 0 && time <= WEEK).sort((a, b) => a - b)
  let short = 0
  let lost = 0
  let from = 0
  for (const to of times) {
    let wanted = from >= idle ? pace * (to - from) : 0
    for (const limit of [...running].sort((a, b) => a.resetsIn - b.resetsIn)) {
      const taken = Math.min(limit.left, wanted)
      limit.left -= taken
      wanted -= taken
    }
    short += wanted
    for (const limit of running) {
      if (limit.resetsIn !== to || to === WEEK) continue
      lost += limit.left * Math.min(1, (WEEK - to) / (WEEK - LOST_IN_FULL))
      limit.left = limit.after
      limit.resetsIn += WEEK
    }
    from = to
  }
  return { short, lost }
}

/** The highest pace up to `most` that `holds`, where every pace under one that holds does too. */
function fastest(most: number, holds: (pace: number) => boolean): number {
  if (holds(most)) return most
  let [low, high] = [0, most]
  for (let step = 0; step < 40; step++) {
    const middle = (low + high) / 2
    if (holds(middle)) low = middle
    else high = middle
  }
  return low
}

export interface Pace {
  advice: Advice
  /** How much would be left now on pace, 0-100: more than there is only where the advice is to slow down, less only where it is not. */
  leftOnPace: number
  /** How far it is, 0-1, from the slowest pace with this advice to the fastest one; "use more" and "a bit more" count as one. */
  within: number
}

/** How far `at` is from `from` to `to`, 0-1; the middle where the two are one. */
const between = (at: number, from: number, to: number): number => (to > from ? Math.min(Math.max((at - from) / (to - from), 0), 1) : 0.5)

/** The pace of `accounts`, one at least, together, and what to do about it. */
export function paceFor(accounts: readonly CountedAccount[], now: number): Pace {
  const limits = accounts.map(account => limitLeftOf(account, now))
  const pace = sum(accounts, account => paceOf(account, now))
  const week = sum(accounts, account => account.capacity)
  const nothing = week * 1e-6
  const { short, lost } = forecast(limits, pace)
  /** The fastest pace that does not run out within the 7 days. */
  const lasting = fastest(sum(limits, limit => limit.left + limit.after) / WEEK, tried => forecast(limits, tried).short <= nothing)
  const times = pace === 0 ? 0 : pace / lasting
  // The advice looks at the 7 days to come, so what is left can be on the other side of an even use than the advice says, such as with accounts that reset on different days: on pace is then what is left.
  const [evenlyLeft, left] = [evenlyLeftOf(accounts, now), leftOf(accounts)]
  // Running out is no reason to slow down where what is saved now is lost at a reset before that.
  if (short > nothing && forecast(limits, pace, 1).short < short - nothing) {
    const leftOnPace = Math.max(evenlyLeft, left)
    // "A lot" goes on for as much again as "a little" does.
    if (times > A_LOT) return { advice: 'slow-down-a-lot', leftOnPace, within: between(times, A_LOT, 2 * A_LOT - 1) }
    return { advice: 'slow-down-a-little', leftOnPace, within: between(times, 1, A_LOT) }
  }
  const leftOnPace = Math.min(evenlyLeft, left)
  const few = LOST_FEW * week
  /** The slowest pace that is "on pace". */
  const enough = fastest(lasting, tried => forecast(limits, tried).lost >= few)
  if (lost < few) return { advice: 'on-pace', leftOnPace, within: between(pace, enough, lasting) }
  // As fast as loses nothing, where that lasts.
  const room = fastest(lasting, tried => forecast(limits, tried).lost > nothing)
  return { advice: room > ROOM * pace ? 'use-more' : 'use-a-bit-more', leftOnPace, within: between(pace, 0, enough) }
}
