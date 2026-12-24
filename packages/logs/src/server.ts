import { nodeGitRunner } from '@openagt/git-branches'
import { read, type RpcHost } from '@openagt/hooks/rpc'
import type { PersonActivity } from './people.js'
import { peopleAt } from './reads.js'

// The logs' server part (`@openagt/hooks/rpc`): what their Overview card reads, as the command
// prints it (`reads.ts`); their lists of sessions draw the shell's own read. What a caller sends is
// checked here, whatever its type says: it comes from a page.

const DAY = 86_400_000

/** A count a page asks for: a whole number above 0. */
function count(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Error(`${name} is a whole number above 0`)
  return value
}

/** Who works in the project, with what they did in the last `days` days: what `logs people` prints. */
export const people = read(
  async (host: RpcHost, input: { days: number }): Promise<PersonActivity[]> => peopleAt(host.root, Date.now() - count('days', input.days) * DAY, nodeGitRunner()),
)
