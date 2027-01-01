import type { RpcHost } from '@openagt/ui/rpc'
import { isSessionId } from '../record.js'
import type { SessionRef } from '../engine/host.js'

/** The session `sessionId` of the project a call is in, or of the sessions with no project, as this computer's sessions are asked about it; none for an id no session has. */
export async function refOf(host: Pick<RpcHost, 'project'>, sessionId: string): Promise<SessionRef | undefined> {
  if (typeof sessionId !== 'string' || !isSessionId(sessionId)) return undefined
  const project = await host.project()
  return { id: sessionId, ...(project ? { project } : {}) }
}
