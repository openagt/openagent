import { availableParallelism, totalmem } from 'node:os'
import { MAX_AGENTS } from './names.js'

const GIB = 1024 ** 3

/** What a computer has for its runs: CPUs, and GB of memory. */
export interface ComputerSize {
  cpus: number
  memory: number
}

/** The size of this computer. */
export const thisComputer = (): ComputerSize => ({ cpus: availableParallelism(), memory: totalmem() / GIB })

/** The fewest runs at once `agents: by-computer` gives, however small the computer. */
export const LEAST_BY_COMPUTER = 4

/**
 * How many runs of a command may be in flight at once where its skill says `agents: by-computer`: one for every 2 CPUs and
 * every 4 GB of memory, whichever gives fewer. A run mostly waits for its model, but takes several GB and CPUs while it builds
 * and tests, and not all do at once.
 */
export function agentsByComputer({ cpus, memory }: ComputerSize = thisComputer()): number {
  return Math.min(MAX_AGENTS, Math.max(LEAST_BY_COMPUTER, Math.floor(Math.min(cpus / 2, memory / 4))))
}
