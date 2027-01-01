import { usePolled } from '@openagt/ui/module'
import type { SessionDoing } from '../src/in-dashboard/log/doing.js'
import { projectSessions } from './parts/server.js'
import type { ActiveSession } from './use-at-work.js'

/** How often what runs at work are doing is read: their last step, as a chat's live line moves. */
const DOING_EVERY_MS = 2_000

/** What no session is doing: one object, so a read that finds nothing changes nothing. */
const NOTHING_DOING: Record<string, SessionDoing> = {}

/**
 * What each of these sessions is doing now, by project and session (`${projectId}/${sessionId}`): the last step
 * its diary says it took, or said. Only a session of this computer's whose diary has a step has an entry.
 */
export function useSessionsDoing(sessions: readonly ActiveSession[]): Record<string, SessionDoing> {
  const byProject = new Map<string, string[]>()
  for (const session of sessions) byProject.set(session.projectId, [...(byProject.get(session.projectId) ?? []), session.sessionId])
  const key = [...byProject].map(([project, ids]) => `${project}:${ids.join(',')}`).join(';')
  const { value } = usePolled<Record<string, SessionDoing>>(
    key === ''
      ? null
      : async () => {
          const answers = await Promise.all([...byProject].map(async ([project, ids]) => [project, await projectSessions.doing(project, { sessionIds: ids })] as const))
          return Object.fromEntries(answers.flatMap(([project, doing]) => Object.entries(doing).map(([id, step]) => [`${project}/${id}`, step])))
        },
    NOTHING_DOING,
    DOING_EVERY_MS,
    [key],
    'previous',
  )
  return value
}
