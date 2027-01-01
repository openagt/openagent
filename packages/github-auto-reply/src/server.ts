import { projectSessions } from '@openagt/sessions'
import { read, type RpcHost } from '@openagt/ui/rpc'
import { owedPath, readOwed, type OwedLine } from './owed.js'

// github-auto-reply's server part (`@openagt/ui/rpc`): what a session's page reads of what its
// session owes on GitHub. What a caller sends is checked here, whatever its type says: it comes from a page.

export type { OwedLine } from './owed.js'

/** The comments the session `sessionId` was handed and whether each is answered, in the order handed; none for an id that names no session of the project. */
export const owed = read(async (host: RpcHost, input: { sessionId: string }): Promise<OwedLine[]> => {
  if (typeof input.sessionId !== 'string' || (await projectSessions(host).sessions({ ids: [input.sessionId] })).length === 0) return []
  return readOwed(owedPath(host.root, input.sessionId))
})
