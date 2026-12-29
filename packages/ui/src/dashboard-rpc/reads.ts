import { withProjectsUnder } from '../dashboard/projects-under.js'
import { SESSIONS_ID } from '../project-address.js'
import { moduleAgents, type ModuleAgent, type ModuleAgentsWanted } from '../dashboard/module-agents.js'
import { readRun, readRuns, type AgentMeta } from '../store/index.js'
import { isRunId, requestsReadBy } from '@openagt/sessions'
import { buildOverview, type Overview } from '../dashboard/overview.js'
import { buildWaiting, type Waiting } from '../dashboard/waiting.js'
import { keptRead } from '../dashboard/kept-reads.js'
import type { ProjectionRead, ProjectSummary } from '../dashboard/projects.js'
import { buildActivity, type Activity } from '../dashboard/activity.js'
import { buildDashboard, type DashboardData } from '../dashboard/dashboard.js'
import { contextProject, contextProjects, contextRuns, resolveProjectPath, type DashboardContext } from './context.js'
import { callerNow } from '@openagt/team'
import type { ProjectRef } from '@openagt/plugins'
import { markOtherHost, requestsKnown, withPrStates } from '../dashboard/run-rows.js'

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

/** One session of a project, whole, as its page shows it; null for one that is not there. */
export async function onRun(ctx: DashboardContext, projectId: string, agentId: string): Promise<AgentMeta | null> {
  const at = isRunId(agentId) ? await contextProject(projectId) : undefined
  const run = at && (await readRun(ctx.sessions, at.project, agentId))
  if (!run) return null
  const [row] = withPrStates([markOtherHost(run)], requestsKnown(requestsReadBy(ctx.plugins)))
  if (at.project) return row!
  return withProjectsUnder([row!], await contextProjects().list().catch(() => []))[0]!
}

/**
 * The project's runs, most-recent first (or `[]`): a working
 * run as it stands now, the moment it starts, and every recorded one, with what the modules read
 * of each marked on it. The sessions with no project are a project of their own here.
 */
async function projectRuns(ctx: DashboardContext, projectId: string): Promise<AgentMeta[]> {
  if (projectId === SESSIONS_ID) return sessionRows(ctx)
  const at = await contextProject(projectId)
  const cwd = await resolveProjectPath(projectId)
  const [own, sessions] = await Promise.all([at && cwd ? runRows(ctx, at.project) : [], sessionRows(ctx).catch((): AgentMeta[] => [])])
  // A session with no project that has a copy of this one is listed here too.
  return [...own, ...sessions.filter(agent => agent.under?.some(project => project.id === projectId))]
}

/** The sessions with no project, as their list shows them, each with the projects it is listed under. */
async function sessionRows(ctx: DashboardContext): Promise<AgentMeta[]> {
  const home = await resolveProjectPath(SESSIONS_ID)
  if (!home) return []
  const [rows, projects] = await Promise.all([runRows(ctx, undefined), contextProjects().list().catch(() => [])])
  return withProjectsUnder(rows, projects)
}

/** A project's runs as its list shows them, marked with what the modules read of them. */
async function runRows(ctx: DashboardContext, project: ProjectRef | undefined): Promise<AgentMeta[]> {
  return withPrStates((await readRuns(ctx.sessions, project)).map(agent => markOtherHost(agent)), requestsKnown(requestsReadBy(ctx.plugins)))
}

/**
 * A project's runs as a module sees them ({@link ModuleAgent}), only the ones it asks for: a card
 * shows a few of the hundreds a project keeps, and each run in the few fields a module reads, so
 * what the page reads for it is that much smaller.
 */
export async function onModuleAgents(ctx: DashboardContext, projectId: string, wanted: ModuleAgentsWanted = {}): Promise<ModuleAgent[]> {
  return moduleAgents(await projectRuns(ctx, projectId), wanted)
}

/** The cross-project Overview (#437): what is running now, and recent projects. */
export function onOverview(ctx: DashboardContext): Promise<Overview> {
  // A page's first read: the last answer stands in while a slow one is read (kept-reads.ts).
  return keptRead(`onOverview:${callerNow()?.login ?? ''}`, () => withProjects(projects => buildOverview(projects, { agents: project => contextRuns(ctx, project), sessions: () => sessionRows(ctx) })))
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

/**
 * The cross-project "New activity" feed (#627): recent run started/finished transitions, newest
 * first, with the projects that were read whole beside them (#1625) — see {@link onWaiting}.
 */
export async function onActivity(ctx: DashboardContext): Promise<ProjectionRead<Activity>> {
  return withProjects(projects => buildActivity(projects, { readAgents: project => contextRuns(ctx, project) }))
}

/** The Overview dashboard page (#471): the {@link onOverview} rollup, and how many projects there are. */
export async function onDashboard(ctx: DashboardContext): Promise<DashboardData> {
  const projects = await contextProjects().list().catch(() => [])
  const of = projects.map(project => project.path).join('\n')
  const building = (buildingDashboard ??= buildDashboard(projects, { agents: project => contextRuns(ctx, project), sessions: () => sessionRows(ctx) })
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
