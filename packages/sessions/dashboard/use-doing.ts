import { usePolled } from '@openagt/ui/module'
import type { AgentDoing } from '../src/in-dashboard/log/doing.js'
import { projectSessions } from './parts/server.js'
import type { ActiveAgent } from './use-at-work.js'

/** How often what runs at work are doing is read: their last step, as a chat's live line moves. */
const DOING_EVERY_MS = 2_000

/** What no session is doing: one object, so a read that finds nothing changes nothing. */
const NOTHING_DOING: Record<string, AgentDoing> = {}

/**
 * What each of these sessions is doing now, by project and session (`${projectId}/${agentId}`): the last step
 * its diary says it took, or said. Only a session of this computer's whose diary has a step has an entry.
 */
export function useSessionsDoing(sessions: readonly ActiveAgent[]): Record<string, AgentDoing> {
  const byProject = new Map<string, string[]>()
  for (const session of sessions) byProject.set(session.projectId, [...(byProject.get(session.projectId) ?? []), session.agentId])
  const key = [...byProject].map(([project, ids]) => `${project}:${ids.join(',')}`).join(';')
  const { value } = usePolled<Record<string, AgentDoing>>(
    key === ''
      ? null
      : async () => {
          const answers = await Promise.all([...byProject].map(async ([project, ids]) => [project, await projectSessions.doing(project, { agentIds: ids })] as const))
          return Object.fromEntries(answers.flatMap(([project, doing]) => Object.entries(doing).map(([id, step]) => [`${project}/${id}`, step])))
        },
    NOTHING_DOING,
    DOING_EVERY_MS,
    [key],
    'previous',
  )
  return value
}
