import { read, type RpcHost } from '@openagt/hooks/rpc'
import { owedPath, readOwed, type OwedLine } from './owed.js'

// github-auto-reply's server part (`@openagt/hooks/rpc`): what a session's page reads of what its
// run owes on GitHub. What a caller sends is checked here, whatever its type says: it comes from a page.

export type { OwedLine } from './owed.js'

/** The comments the run `agentId` was handed and whether each is answered, in the order handed; none for an id that names no run of the project. */
export const owed = read(async (host: RpcHost, input: { agentId: string }): Promise<OwedLine[]> => {
  if (typeof input.agentId !== 'string' || (await host.runs({ ids: [input.agentId] })).length === 0) return []
  return readOwed(owedPath(host.root, input.agentId))
})
