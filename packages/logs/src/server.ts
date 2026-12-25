import { listSessions } from '@openagt/agent-driver'
import { nodeGitRunner } from '@openagt/git-branches'
import { requestsOfSessions } from '@openagt/github'
import { read, type RpcHost } from '@openagt/hooks/rpc'
import type { PersonActivity } from './people.js'
import { peopleAt } from './reads.js'
import { readSessions, type SessionsAsked, type SessionsRead } from './sessions.js'

// The logs' server part (`@openagt/hooks/rpc`): what their Overview card reads, as the command
// prints it (`reads.ts`), and the sessions their lists show (`sessions.ts`). What a caller sends is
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

/** The sessions a list shows: of the project the call is in, or everywhere. */
export const sessions = read(async (host: RpcHost, { everywhere, limit, kept }: SessionsAsked): Promise<SessionsRead> => {
  const ids = Array.isArray(kept) ? kept.filter(id => typeof id === 'string') : []
  return readSessions({ everywhere: everywhere === true, limit: count('limit', limit), kept: ids }, everywhere === true ? undefined : await host.project(), { projects: host.projects, sessions: listSessions, requests: requestsOfSessions })
})
