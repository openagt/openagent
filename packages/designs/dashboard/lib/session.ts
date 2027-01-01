import { readSessions, type ModuleSession } from '@openagt/sessions/parts'
import { usePolled, type ModuleHost } from '@openagt/ui/module'

/** Whether a session's agent is at work now, read every few seconds: a board it has yet to write is being written. */
export function useWorking(host: ModuleHost, projectId: string, sessionId: string | undefined, given?: boolean): boolean {
  const { value } = usePolled<ModuleSession | undefined>(
    sessionId === undefined || given !== undefined ? null : async () => (await readSessions(projectId, { ids: [sessionId] }))[0],
    undefined,
    5_000,
    [projectId, sessionId, given],
    'previous',
  )
  return given ?? value?.status === 'running'
}
