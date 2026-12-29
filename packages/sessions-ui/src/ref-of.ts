import { isRunId } from '@openagt/agent-driver'
import type { RpcHost } from '@openagt/hooks/rpc'
import type { RunRef } from '@openagt/sessions'

/** The session `agentId` of the project a call is in, or of the sessions with no project, as this computer's sessions are asked about it; none for an id no session has. */
export async function refOf(host: Pick<RpcHost, 'project'>, agentId: string): Promise<RunRef | undefined> {
  if (typeof agentId !== 'string' || !isRunId(agentId)) return undefined
  const project = await host.project()
  return { id: agentId, ...(project ? { project } : {}) }
}
