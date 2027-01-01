import { COMPUTER, localStore, type Store } from '@openagt/local-data'
import type { MemoryLook } from './computer.js'

/**
 * The looks of the last hour, which the card's graphs show. They are in memory while OpenAgent runs, and in this
 * computer's data while it does not: it starts again for each update, and the graphs go on from there (#3357).
 */

/** What one look found: over the seconds since the one before, for the CPUs. */
export interface Look {
  /** When, in ms since the epoch. */
  at: number
  /** The share of the CPUs the agents used, and the share everything else did: 0 to 1, together at most 1. */
  agents: number
  other: number
  /** How many tasks had work to do, on average. */
  runnable: number
  cpus: number
  memory: MemoryLook
  /** The memory the agents hold, in bytes: at most what is used. */
  agentsMemory: number
}

/** How long the looks are kept: what the card's graphs show. */
export const KEPT_MS = 60 * 60_000

/** The version that starts reads what the one before it saved: name the file anew when {@link Look} changes. */
const FILE = 'computer-resources/last-hour.json'

/** The looks kept when OpenAgent last stopped, oldest first; none where there are none, or they cannot be read. */
export async function readLooks(store: Store = localStore()): Promise<Look[]> {
  try {
    return (JSON.parse((await store.read(COMPUTER, FILE)) ?? '{}') as { looks?: Look[] }).looks ?? []
  } catch {
    return []
  }
}

export async function saveLooks(looks: readonly Look[], store: Store = localStore()): Promise<void> {
  await store.save(COMPUTER, { [FILE]: `${JSON.stringify({ looks })}\n` })
}
