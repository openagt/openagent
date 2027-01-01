import type { Plugins, ProjectRef } from '@openagt/plugins'
import { sessionsOf } from '../engine/sessions-of.js'
import { isSessionId } from '../record.js'
import { requestsReadBy } from '../requests.js'
import { markOtherHost, requestsKnown, withPrStates } from './marks.js'
import { projectsUnder, withProjectsUnder } from './projects-under.js'
import { readRow, readRows, type SessionMeta } from './row.js'

// The rows of sessions, whole, as every list and page of the dashboard shows them: each as this computer's sessions
// say it, marked with how its pull requests stand and whether it is another computer's, and one with no project
// with the projects it is listed under.

/** What rows are made from: the app's modules, and every project on the list, asked for the sessions with no project only. */
export interface RowsOf {
  readonly plugins: Plugins
  projects(): Promise<readonly ProjectRef[]>
}

/** The projects on the list; none where they cannot be read: a session is listed under none then. */
const listed = (from: RowsOf): Promise<readonly ProjectRef[]> => from.projects().catch(() => [])

const marked = (from: RowsOf, rows: SessionMeta[]): SessionMeta[] => withPrStates(rows.map(row => markOtherHost(row)), requestsKnown(requestsReadBy(from.plugins)))

/** A project's sessions, or with none the sessions with no project, newest first; none where they cannot be read. */
export async function sessionRows(from: RowsOf, project: ProjectRef | undefined): Promise<SessionMeta[]> {
  const read = readRows(sessionsOf(from.plugins), project)
  if (project) return marked(from, await read)
  const [rows, projects] = await Promise.all([read, listed(from)])
  return withProjectsUnder(marked(from, rows), projects)
}

/** One session of a project, or of the sessions with no project; none for one that is not there, or an id no session has. */
export async function sessionRow(from: RowsOf, project: ProjectRef | undefined, id: string): Promise<SessionMeta | undefined> {
  const read = isSessionId(id) ? await readRow(sessionsOf(from.plugins), project, id) : undefined
  if (!read) return undefined
  const [row] = marked(from, [read])
  if (project) return row
  const under = projectsUnder(row, await listed(from))
  return under.length > 0 ? { ...row!, under } : row
}
