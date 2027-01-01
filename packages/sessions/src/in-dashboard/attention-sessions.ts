import { metaOf, type SessionMeta } from '../rows/row.js'
import { projectsUnder } from '../rows/projects-under.js'
import { sessionsOf } from '../engine/sessions-of.js'
import { callerNow, sameLogin, type TeamCaller } from '@openagt/team'
import type { ProjectRef } from '@openagt/plugins'
import type { AppContext, AttentionSession } from '@openagt/ui/plugin'

// What the list of what waits on the person has to know of a session (`ui.sessions`).

/** What that list has to know of the project's sessions, or with none of the ones with no project. Fails where they cannot be read. */
export async function attentionSessions(project: ProjectRef | undefined, app: Pick<AppContext, 'plugins' | 'projects'>, viewer: TeamCaller | undefined = callerNow()): Promise<ReadonlyMap<string, AttentionSession>> {
  const [rows, projects] = await Promise.all([sessionsOf(app.plugins).list(project), project ? [] : app.projects().catch(() => [])])
  return new Map(
    rows.map(metaOf).map(row => {
      const whose = whoseIs(row, viewer)
      const under = projectsUnder(row, projects).map(({ id }) => id)
      return [row.id, { ...(row.status === 'running' ? { working: true as const } : {}), ...(whose !== undefined ? { whose } : {}), ...(under.length > 0 ? { under } : {}) }]
    }),
  )
}

/**
 * Whose a session is that `viewer` did not start, by their first name, on a computer shared by a team:
 * the list is everyone's, and a row of someone else's session read as one's own. Who a session is for
 * is the caller it was started for, on its record; one with none is from before Team mode, every
 * owner's. On a computer of one person (no viewer) every session is theirs.
 */
function whoseIs(row: SessionMeta, viewer: TeamCaller | undefined): string | undefined {
  if (!viewer) return undefined
  const startedFor = row.options?.caller
  if (startedFor ? sameLogin(startedFor.login, viewer.login) : viewer.owner) return undefined
  return startedFor?.name?.trim().split(/\s+/)[0] || (startedFor?.login ?? (viewer.owners.length === 1 ? viewer.owners[0] : 'Owners'))
}
