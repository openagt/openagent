import { SESSIONS_ID } from '../project-address.js'
import { buildWaiting, type Waiting } from '../dashboard/waiting.js'
import { keptRead } from '../dashboard/kept-reads.js'
import type { ProjectionRead, ProjectSummary } from '../dashboard/projects.js'
import { distributionApp } from '../distribution-app.js'
import { contextProjects, contextRuns, resolveProjectPath, type DashboardContext } from './context.js'
import { callerNow } from '@openagt/team'

// The read model behind the dashboard (#405): where something works, and what waits on
// the person, across the projects, each backed by the readers that own the files, so the dashboard stays a
// projection of the same files. They live beside the daemon rather than in the browser's own tree so
// it can serve them in-process; the dashboard calls them by name over `POST /_rpc/<name>`. What a
// session's own page reads of it (its log, its live stream) is `@openagt/sessions-ui`'s.

/** Run a cross-project rollup over every registered project, tolerating a failed registry read. */
async function withProjects<T>(build: (projects: ProjectSummary[]) => Promise<T>): Promise<T> {
  const projects = await contextProjects().list().catch(() => [])
  return build(projects)
}

/** The projects something works in now, by id, as the modules say it (`ui.working`). */
export function onWorking(_ctx: DashboardContext): Promise<string[]> {
  // A page's first read: the last answer stands in while a slow one is read (kept-reads.ts).
  return keptRead('onWorking', async () => (await distributionApp()).working())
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
