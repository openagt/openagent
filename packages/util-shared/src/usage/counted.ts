import type { CountedAccount } from './advice.js'
import { planOf } from './plans.js'

// An account as it counts beside others (`advice.ts`), from what is read of it.

/** How long the limits an account is counted by last, ms: its week, or, for a plan with none, its month. */
const LASTS: Readonly<Record<string, number>> = { seven_day: 7 * 24 * 60 * 60_000, thirty_day: 30 * 24 * 60 * 60_000 }

/** Whose accounts they are: Claude's, or ChatGPT's, which Codex signs in with. */
export type Service = 'claude' | 'codex'

/** How much is used of one of an account's limits. */
export interface ReadWindow {
  /** The limit, by its service's own word: `five_hour`, `seven_day`, `thirty_day`, `seven_day_opus`. */
  window: string
  /** How much of it is gone, 0-100. */
  percentUsed: number
  /** When it resets, epoch ms, where the reading said. */
  resetsAt?: number
}

/** What is read of an account. */
export interface ReadAccount {
  /** Its plan, by its service's own word. */
  plan?: string | undefined
  windows: readonly ReadWindow[]
  /** Until when it is kept out, epoch ms. */
  limitedUntil?: number | undefined
  /** Its agent refused it, rather than a limit keeping it out. */
  refused?: string | undefined
}

/** An account signed in as it counts at `now`, by its longest limit; none where its agent refuses it, or nothing was read of it. */
export function countedAccount(service: Service, { plan, windows, limitedUntil, refused }: ReadAccount, now: number): CountedAccount | undefined {
  const limited = limitedUntil !== undefined && limitedUntil > now
  if (limited && refused !== undefined) return undefined
  // A model's own week is no limit of the whole account.
  const limits = windows.filter(({ window }) => window === 'five_hour' || LASTS[window] !== undefined)
  const longest = limits.filter(({ window }) => LASTS[window] !== undefined).sort((a, b) => LASTS[b.window]! - LASTS[a.window]!)[0]
  if (longest === undefined) return undefined
  // One gone past its reset is empty again.
  const used = ({ percentUsed, resetsAt }: ReadWindow): number => (resetsAt !== undefined && resetsAt <= now ? 0 : percentUsed)
  const resets = [...(limited ? [limitedUntil] : []), ...limits.flatMap(window => (used(window) >= 100 && window.resetsAt !== undefined ? [window.resetsAt] : []))]
  return {
    capacity: planOf(service, plan).capacity,
    percentUsed: used(longest),
    lasts: LASTS[longest.window]!,
    ...(longest.resetsAt !== undefined ? { resetsAt: longest.resetsAt } : {}),
    ...(resets.length > 0 ? { outUntil: Math.max(...resets) } : {}),
  }
}
