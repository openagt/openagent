import { SESSIONS_ID } from '../project-address.js'
import { sessionRows, type AgentMeta, type RowsOf } from '@openagt/sessions'
import { buildOverview, type Overview } from '../dashboard/overview.js'
import { buildWaiting, type Waiting } from '../dashboard/waiting.js'
import { keptRead } from '../dashboard/kept-reads.js'
import type { ProjectionRead, ProjectSummary } from '../dashboard/projects.js'
import { buildDashboard, type DashboardData } from '../dashboard/dashboard.js'
import { contextProject, contextProjects, contextRuns, resolveProjectPath, type DashboardContext } from './context.js'
import { callerNow } from '@openagt/team'

// The read model behind the dashboard (#405): the lists of sessions, and what the Overview shows
// across the projects, each backed by the readers that own the files, so the dashboard stays a
// projection of the same files. They live beside the daemon rather than in the browser's own tree so
// it can serve them in-process; the dashboard calls them by name over `POST /_rpc/<name>`. What a
// session's own page reads of it (its log, its live stream) is `@openagt/sessions-ui`'s.

/** Run a cross-project rollup over every registered project, tolerating a failed registry read. */
async function withProjects<T>(build: (projects: ProjectSummary[]) => Promise<T>): Promise<T> {
  const projects = await contextProjects().list().catch(() => [])
  return build(projects)
}

/** What the rows of sessions are made from: the app's modules, and the projects on the list. */
const rowsFrom = (ctx: DashboardContext): RowsOf => ({
  plugins: ctx.plugins,
  projects: async () => (await contextProjects().list()).map(({ id, name, path }) => ({ id, name, dir: path })),
})

/** The sessions with no project, as their list shows them, each with the projects it is listed under. */
async function noProjectRows(ctx: DashboardContext): Promise<AgentMeta[]> {
  return (await resolveProjectPath(SESSIONS_ID)) ? sessionRows(rowsFrom(ctx), undefined) : []
}

/** The cross-project Overview (#437): what is running now, and recent projects. */
export function onOverview(ctx: DashboardContext): Promise<Overview> {
  // A page's first read: the last answer stands in while a slow one is read (kept-reads.ts).
  return keptRead(`onOverview:${callerNow()?.login ?? ''}`, () => withProjects(projects => buildOverview(projects, { agents: project => contextRuns(ctx, project), sessions: () => noProjectRows(ctx) })))
}

/**
 * What waits on the person, across the projects (#632, #2394): every module's `waiting` items of
 * `ui.attention`, and the ones the shell still finds itself, newest first, plus which projects
 * were read whole (#1625).
 *
 * The panels render `items` and ignore the rest. The browser's notifier is the caller that cannot:
 * it keeps a baseline of what was already waiting when the page opened, and a queue that came back
 * empty because the git host was unreachable is not a baseline — taking it for one announces the whole
 * backlog the moment the git host answers.
 */
export function onWaiting(ctx: DashboardContext): Promise<ProjectionRead<Waiting>> {
  // A page's first read: the last answer stands in while a slow one is read (kept-reads.ts). Each person's own: who waits is said by whom it is for.
  return keptRead(`onWaiting:${callerNow()?.login ?? ''}`, () =>
    withProjects(async projects => buildWaiting(projects, { agents: project => contextRuns(ctx, project), questions: (project, id) => ctx.sessions.questions({ id, ...(project ? { project: { id: project.id, dir: project.path } } : {}) }) }, await resolveProjectPath(SESSIONS_ID).catch(() => undefined))),
  )
}

/** The Overview dashboard page (#471): the {@link onOverview} rollup, and how many projects there are. */
export async function onDashboard(ctx: DashboardContext): Promise<DashboardData> {
  const projects = await contextProjects().list().catch(() => [])
  const of = projects.map(project => project.path).join('\n')
  const building = (buildingDashboard ??= buildDashboard(projects, { agents: project => contextRuns(ctx, project), sessions: () => noProjectRows(ctx) })
    .then(view => ((lastDashboard = { of, view }), view))
    .finally(() => (buildingDashboard = undefined)))
  if (lastDashboard?.of !== of) return building
  // Its answer is for the next ask; a build that failed leaves the last answer standing.
  building.catch(() => undefined)
  return lastDashboard.view
}

/**
 * The Overview's summary as last built, and the build under way: it reads every project's runs at
 * work, so a page is answered at once with the last summary for the same projects while it is
 * built again behind it.
 */
let lastDashboard: { of: string; view: DashboardData } | undefined
let buildingDashboard: Promise<DashboardData> | undefined
