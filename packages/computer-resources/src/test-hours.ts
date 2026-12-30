import type { Hour } from './history.js'

// What the tests of this package share.

/** An hour's record: `at` as `2026-12-30T15`, a full hour of one agent at work with nothing short unless said. */
export function hour(at: string, given: Partial<Hour> = {}): Hour {
  return { at: `${at}:00:00.000Z`, minutes: 60, cpuShort: 0, memoryShort: 0, short: 0, agents: 0, other: 0, atOnce: 1, ...given }
}
