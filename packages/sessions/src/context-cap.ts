import type { ContextPick } from './session-options.js'

// How much conversation a session holds, by the pick made for it (`ContextPick`): the caps a person
// picks among, in words, and what a pick puts on a session. Node-free: the pages show them.

/** The cap a session holds when none is picked. */
export const DEFAULT_CONTEXT_CAP = 500_000

/** The caps a person picks among (#2598), the default with them: less is not worth a press. */
export const CONTEXT_CAPS = [200_000, DEFAULT_CONTEXT_CAP, 1_000_000] as const

/** A cap in words, as a person picks it: "200k", "1M", "1.5M". */
export function capWords(tokens: number): string {
  return tokens >= 1_000_000 ? `${Math.round(tokens / 100_000) / 10}M` : `${Math.round(tokens / 1_000)}k`
}

/**
 * The caps offered for a model whose window is `window` tokens (#2598): the ones under it, as a cap
 * at or above it is the model's full window (neither agent provider is told one then). All of them
 * where nobody said the window.
 */
export function capsUnder(window: number | undefined): number[] {
  return CONTEXT_CAPS.filter(cap => window === undefined || cap < window)
}

/** Whether a session given `pick` holds the model's full window: `full`, or a cap at or above the window. */
export function holdsFullWindow(pick: ContextPick, window: number | undefined): boolean {
  return pick === 'full' || (window !== undefined && pick >= window)
}

/** The pick a session starts with and its record keeps: the one picked, else {@link DEFAULT_CONTEXT_CAP}. */
export function startingContext(pick: ContextPick | undefined): ContextPick {
  return pick ?? DEFAULT_CONTEXT_CAP
}

/**
 * The cap in tokens a session's recorded pick puts on its session: none for the model's full window.
 * A session records the pick it started with ({@link startingContext}), so a record with none is of a
 * session from before sessions were capped, which ran on the full window, and goes on with it.
 */
export function contextCapOf(pick: ContextPick | undefined): number | undefined {
  return typeof pick === 'number' ? pick : undefined
}
