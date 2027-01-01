import type { RpcHost } from '@openagt/ui/rpc'
import { isSessionId } from '../record.js'
import type { SessionRef } from '../engine/host.js'

/** The session `agentId` of the project a call is in, or of the sessions with no project, as this computer's sessions are asked about it; none for an id no session has. */
export async function refOf(host: Pick<RpcHost, 'project'>, agentId: string): Promise<SessionRef | undefined> {
  if (typeof agentId !== 'string' || !isSessionId(agentId)) return undefined
  const project = await host.project()
  return { id: agentId, ...(project ? { project } : {}) }
}
