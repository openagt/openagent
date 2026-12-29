import { readAgents, type ModuleAgent } from '@openagt/sessions-ui/parts'
import { usePolled, type ModuleHost } from '@openagt/ui/module'

/** Whether a session's agent is at work now, read every few seconds: a board it has yet to write is being written. */
export function useWorking(host: ModuleHost, projectId: string, agentId: string | undefined, given?: boolean): boolean {
  const { value } = usePolled<ModuleAgent | undefined>(
    agentId === undefined || given !== undefined ? null : async () => (await readAgents(projectId, { ids: [agentId] }))[0],
    undefined,
    5_000,
    [projectId, agentId, given],
    'previous',
  )
  return given ?? value?.status === 'running'
}
