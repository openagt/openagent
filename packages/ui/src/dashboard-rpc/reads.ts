import { withProjectsUnder } from '../dashboard/projects-under.js'
import { SESSIONS_ID } from '../project-address.js'
import { stat } from 'node:fs/promises'
import { moduleAgents, type ModuleAgent, type ModuleAgentsWanted } from '../dashboard/module-agents.js'
import { sessionInfo, type SessionInfo } from '../agent-view.js'
import { doingOf, readRun, readRunEvents, readRuns, type AgentDoing, type AgentMeta, isRunId } from '../store/index.js'
import { readDocs, type WorkspaceDoc } from '../dashboard/docs.js'
import { buildOverview, buildRecentAgents, type FoundAgent, type Overview, type RecentAgent } from '../dashboard/overview.js'
import { buildWaiting, type Waiting } from '../dashboard/waiting.js'
import { keptRead } from '../dashboard/kept-reads.js'
import type { ProjectionRead, ProjectSummary } from '../dashboard/projects.js'
import { buildActivity, type Activity } from '../dashboard/activity.js'
import { buildDashboard, type DashboardData } from '../dashboard/dashboard.js'
import { crawlRepoFiles } from '../project.js'
import { contextHosts, contextProject, contextProjects, resolveProjectPath, resolveAgentPath, runHostOf } from './context.js'
import { callerNow, type RunEvent, type ProjectRef, type RunRef } from '@openagt/hooks'
import { markOtherHost, withPrStates } from '../dashboard/run-rows.js'
import { NO_WINDOW, callDetail, windowBefore, windowOf, type CallDetail, type LogWindow } from '../log-window.js'

// The read model behind the dashboard (#405): the agent history, an agent's replay, and the
// surfaced PLAN/TODO docs — each keyed by project id and backed by
// the readers that own those files, so the dashboard stays a projection of the same files. They live beside the daemon rather than in the
// browser's own tree so it can serve them in-process; the dashboard calls them by name over
// `POST /_rpc/<name>`. The live agent stream is its own endpoint (`GET /_rpc/events`).

/** Run a cross-project rollup over every registered project, tolerating a failed registry read. */
async function withProjects<T>(build: (projects: ProjectSummary[]) => Promise<T>): Promise<T> {
  const projects = await contextProjects().list().catch(() => [])
  return build(projects)
}

/**
 * The project's runs, most-recent first (or `[]`), as its list shows them: each in what its row and
 * the search read, and the one open on the page (`open`) whole. A row's prompt is cut to its first
 * {@link LISTED_INTENT_CHARS} characters, and its resume command and options, which only its own page
 * reads, are left out: a list of a hundred runs was 183 KB, read again at each change of the runs.
 */
export async function onAgents(projectId: string, open?: string): Promise<AgentMeta[]> {
  return (await projectRuns(projectId)).map(agent => (agent.id === open ? agent : listed(agent)))
}

/** How much of a run's prompt its row in a list is sent: a row shows a line of it, the search finds a run by its start. */
export const LISTED_INTENT_CHARS = 200

/** A run as a list's row: without what only its own page reads. */
function listed({ resumeCommand: _resume, options: _options, ...agent }: AgentMeta): AgentMeta {
  return agent.intent && agent.intent.length > LISTED_INTENT_CHARS ? { ...agent, intent: `${agent.intent.slice(0, LISTED_INTENT_CHARS)}…` } : agent
}

/**
 * The project's runs, most-recent first (or `[]`), as its hosts say them (`run.host`): a working
 * run as it stands now, the moment it starts, and every recorded one, with what the modules read
 * of each marked on it. The sessions with no project are a project of their own here.
 */
async function projectRuns(projectId: string): Promise<AgentMeta[]> {
  if (projectId === SESSIONS_ID) return sessionRows()
  const at = await contextProject(projectId)
  const cwd = await resolveProjectPath(projectId)
  const [own, sessions] = await Promise.all([at && cwd ? runRows(at.project) : [], sessionRows().catch((): AgentMeta[] => [])])
  // A session with no project that has a copy of this one is listed here too.
  return [...own, ...sessions.filter(agent => agent.under?.some(project => project.id === projectId))]
}

/** The sessions with no project, as their list shows them, each with the projects it is listed under. */
async function sessionRows(): Promise<AgentMeta[]> {
  const home = await resolveProjectPath(SESSIONS_ID)
  if (!home) return []
  const [rows, projects] = await Promise.all([runRows(undefined), contextProjects().list().catch(() => [])])
  return withProjectsUnder(rows, projects)
}

/** A project's runs as its list shows them: its hosts' runs, marked with what the modules read of them. */
async function runRows(project: ProjectRef | undefined): Promise<AgentMeta[]> {
  return withPrStates((await readRuns(contextHosts(), project)).map(agent => markOtherHost(agent)))
}

/** A run of the project `projectId`, as its host is asked about it; none for a project that is not on the list. */
async function runRefOf(projectId: string, agentId: string): Promise<RunRef | undefined> {
  const at = await contextProject(projectId)
  return at ? { id: agentId, ...(at.project ? { project: at.project } : {}) } : undefined
}


/**
 * A project's runs as a module sees them ({@link ModuleAgent}), only the ones it asks for: a card
 * shows a few of the hundreds a project keeps, and each run in the few fields a module reads, so
 * what the page reads for it is that much smaller. The same runs as {@link onAgents}.
 */
export async function onModuleAgents(projectId: string, wanted: ModuleAgentsWanted = {}): Promise<ModuleAgent[]> {
  return moduleAgents(await projectRuns(projectId), wanted)
}

/**
 * The run's own checkout while it has one, as its host finds it: an absolute path, or `null` for a
 * run with none left (a clean run's is removed when it ends). Its menu opens that folder.
 */
export async function onRunCheckout(projectId: string, agentId: string): Promise<string | null> {
  const run = isRunId(agentId) ? await runRefOf(projectId, agentId) : undefined
  const checkout = run ? (await (await runHostOf(run)).find(run).catch(() => undefined))?.checkout : undefined
  // A folder being removed by the run's clean-up is none to open.
  return checkout !== undefined && (await stat(checkout).then(() => true, () => false)) ? checkout : null
}

/** What a session's menu says of it beyond its row in a list. */
export interface SessionMenuFacts {
  /** Its agent session: its id, and its link when it has one. */
  session: SessionInfo | null
  /** The command that picks that session back up in a terminal, as its coding agent says it. */
  resumeCommand?: string
  /** It has a checkout of its own, which its menu opens. */
  ownFolder: boolean
}

/** How long a session's menu waits for its events: it opens on what they say by then. A run just started has none for a moment, and a session's id and link are among the first. */
const MENU_WAIT_MS = 1_000

/** A session's {@link SessionMenuFacts}, for its menu on its row in the sidebar: a list is sent none of them, and its page has them already. Null for a run or a project that is not there. */
export async function onSessionMenu(projectId: string, agentId: string): Promise<SessionMenuFacts | null> {
  const run = isRunId(agentId) ? await runRefOf(projectId, agentId) : undefined
  if (!run) return null
  const [card, events, checkout] = await Promise.all([readRun(contextHosts(), run.project, agentId), runEventsOf(projectId, agentId, MENU_WAIT_MS), onRunCheckout(projectId, agentId)])
  if (!card) return null
  return { session: sessionInfo(events), ...(card.resumeCommand !== undefined ? { resumeCommand: card.resumeCommand } : {}), ownFolder: checkout !== null }
}

/**
 * The end of one run's events, as a page opens on it (`log-window.ts`): its last turn or so, as its
 * host says them, each call without what it printed. An empty window
 * when the run or project is gone.
 */
export async function onAgent(projectId: string, agentId: string): Promise<LogWindow> {
  return windowOf(await runEventsOf(projectId, agentId))
}

/**
 * The batch of a run's events before the place `before` in its log, for a page whose reader
 * scrolled up to the first line it holds: whole turns, up to `upTo` when the lines the page's
 * stream holds start later than `before`.
 */
export async function onAgentBefore(projectId: string, agentId: string, before: number, upTo?: number): Promise<LogWindow> {
  if (!Number.isInteger(before) || before < 0 || (upTo !== undefined && !Number.isInteger(upTo))) return NO_WINDOW
  return windowBefore(await runEventsOf(projectId, agentId), before, upTo)
}

/** What one call of a run printed: a page is not sent it until the call's row is opened. */
export async function onCallDetail(projectId: string, agentId: string, callId: string): Promise<CallDetail> {
  return callDetail(await runEventsOf(projectId, agentId), String(callId))
}

/** The text a run's log names `name` (`GivenItem.kept`), as it was for the run: a page asks for it as it is opened. Null when the run's host does not have it. */
export async function onKept(projectId: string, agentId: string, name: string): Promise<string | null> {
  const run = isRunId(agentId) ? await runRefOf(projectId, agentId) : undefined
  if (!run) return null
  return (await (await runHostOf(run)).kept?.(String(name))) ?? null
}

/** Every event of a run, as its host has them now; none for a run that is not there. */
async function runEventsOf(projectId: string, agentId: string, within?: number): Promise<RunEvent[]> {
  const run = isRunId(agentId) ? await runRefOf(projectId, agentId) : undefined
  if (!run) return []
  return (await readRunEvents(await runHostOf(run), run, within).catch(() => undefined)) ?? []
}

/** What each of the named runs of a project is doing now, by id, as its events say; a run that is not working has no entry. */
export async function onAgentsDoing(projectId: string, agentIds: string[]): Promise<Record<string, AgentDoing>> {
  const at = await contextProject(projectId)
  if (!at) return {}
  const working = (await readRuns(contextHosts(), at.project, { ids: agentIds }).catch((): AgentMeta[] => [])).filter(agent => agent.status === 'running')
  const doing = await Promise.all(
    working.map(async agent => {
      const run: RunRef = { id: agent.id, ...(at.project ? { project: at.project } : {}) }
      const events = await readRunEvents(await runHostOf(run), run).catch(() => undefined)
      const doing = events && doingOf(events)
      return [agent.id, doing && (agent.driver !== undefined ? { ...doing, driver: agent.driver } : doing)] as const
    }),
  )
  return Object.fromEntries(doing.filter((entry): entry is readonly [string, AgentDoing] => entry[1] !== undefined))
}

/** The surfaced PLAN/TODO docs at the workspace root, in sidebar order (or `[]`). */
export async function onDocs(projectId: string): Promise<WorkspaceDoc[]> {
  const cwd = await resolveProjectPath(projectId)
  return cwd ? readDocs(cwd).catch(() => []) : []
}

/** The cross-project Overview (#437): what is running now, and recent projects. */
export function onOverview(): Promise<Overview> {
  // A page's first read: the last answer stands in while a slow one is read (kept-reads.ts).
  return keptRead(`onOverview:${callerNow()?.login ?? ''}`, () => withProjects(projects => buildOverview(projects, { sessions: sessionRows })))
}

/** Recent sessions pooled across every project and the sessions with no project (#shared-shell), the last prompted first, for the home rail: the first `limit`, every one at work or waiting on an answer, and the `kept` ones, by id (pinned, or their work waiting on the person). */
export async function onRecentAgents(limit: number, kept: string[] = []): Promise<RecentAgent[]> {
  return pooledRuns(limit, kept)
}

/** Every run of every project and the sessions with no project, the last prompted first, each in the few fields the jump finds it by and marks it with. */
export async function onAllAgents(): Promise<FoundAgent[]> {
  return (await pooledRuns()).map(({ projectId, projectName, agent: { id, status, title, intent, branch, pr, prTitle, startedAt } }) => ({
    projectId,
    projectName,
    agent: { id, status, startedAt, ...(title !== undefined ? { title } : {}), ...(intent !== undefined ? { intent } : {}), ...(branch !== undefined ? { branch } : {}), ...(pr !== undefined ? { pr } : {}), ...(prTitle !== undefined ? { prTitle } : {}) },
  }))
}

/** The runs of every project, as each project's own list shows them: the `limit` last prompted, every one at work or waiting on an answer and the `kept` ones, or all of them. */
async function pooledRuns(limit?: number, kept: string[] = []): Promise<RecentAgent[]> {
  return withProjects(projects =>
    buildRecentAgents(
      projects,
      {
        agents: project => runRows({ id: project.id, name: project.name, dir: project.path }),
        sessions: sessionRows,
        kept,
      },
      limit,
    ),
  )
}


/**
 * What waits on the person, across the projects (#632, #2394): every module's `waiting` items of
 * `app.attention`, and the ones the shell still finds itself, newest first, plus which projects
 * were read whole (#1625).
 *
 * The panels render `items` and ignore the rest. The browser's notifier is the caller that cannot:
 * it keeps a baseline of what was already waiting when the page opened, and a queue that came back
 * empty because the git host was unreachable is not a baseline — taking it for one announces the whole
 * backlog the moment the git host answers.
 */
export function onWaiting(): Promise<ProjectionRead<Waiting>> {
  // A page's first read: the last answer stands in while a slow one is read (kept-reads.ts). Each person's own: who waits is said by whom it is for.
  return keptRead(`onWaiting:${callerNow()?.login ?? ''}`, () =>
    withProjects(async projects => buildWaiting(projects, {}, await resolveProjectPath(SESSIONS_ID).catch(() => undefined))),
  )
}

/**
 * The cross-project "New activity" feed (#627): recent run started/finished transitions, newest
 * first, with the projects that were read whole beside them (#1625) — see {@link onWaiting}.
 */
export async function onActivity(): Promise<ProjectionRead<Activity>> {
  return withProjects(projects => buildActivity(projects, { readAgents: project => readRuns(contextHosts(), { id: project.id, name: project.name, dir: project.path }) }))
}

/** The Overview dashboard page (#471): the {@link onOverview} rollup, and how many projects there are. */
export async function onDashboard(): Promise<DashboardData> {
  const projects = await contextProjects().list().catch(() => [])
  const of = projects.map(project => project.path).join('\n')
  const building = (buildingDashboard ??= buildDashboard(projects, { sessions: sessionRows })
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

/**
 * The project's files for the `#` context picker (#504) and the Context's file count (#661): every
 * file git sees (tracked + untracked, honoring .gitignore), repo-relative and sorted, via
 * `git ls-files`; `[]` for a project with no folder here.
 * Pass a live `agentId` to list that agent's worktree instead of the project root (#738). The
 * Files pane reads its own list, through its module.
 */
export async function onProjectFiles(projectId: string, agentId?: string): Promise<string[]> {
  // The checkout `agentId` names: its own while the run is live, else the project's root (#738).
  const cwd = await resolveAgentPath(projectId, agentId)
  return cwd ? crawlRepoFiles(cwd).catch(() => []) : []
}

