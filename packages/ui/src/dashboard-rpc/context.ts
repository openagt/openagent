import { readRuns, type AgentMeta } from '../store/index.js'
import type { LocalSessions } from '@openagt/sessions'
import { SESSIONS_ID } from '../project-address.js'
import { defaultProjectsProvider, type ProjectsProvider } from '../dashboard/projects.js'
import type { RunsWatch } from '../dashboard/runs-watch.js'
import type { PreferencesStore } from '../registry.js'
import type { Updater } from '../update/updater.js'
import type { ProjectStateReader } from '../project-state.js'
import type { StartedInResult } from '../dashboard/types.js'
import type { Plugins, ProjectRef } from '@openagt/plugins'

/** Wired by the daemon so `sendStartedAgain` can find or add the project a second `openagent` was started in. */
export type StartedInHandler = (folder: string) => StartedInResult | undefined | Promise<StartedInResult | undefined>


/**
 * What every RPC acts through, its first parameter: the daemon's own, made once as it comes up.
 *
 * Every field is required (D3). These used to be optional because three hosts served this same
 * surface — the daemon, a per-session foreground dashboard, and a public relay — each wiring a
 * different subset, so every RPC carried an "absent capability" branch and the client rendered a
 * degradation matrix. There is one host now, and it wires all of it.
 */
export interface DashboardContext {
  startedIn: StartedInHandler
  /** The app's modules: what they read of pull requests marks the rows of sessions. */
  plugins: Plugins
  /** This computer's sessions, as the dashboard reads them. */
  sessions: LocalSessions
  /** Those sessions, watched for the pages that list them. */
  runsWatch: RunsWatch
  /** The user-preferences store (#410), over the registry file. */
  preferences: PreferencesStore
  /** OpenAgent's own update (#2452), from GitHub main or npm's releases as it is installed; null when it runs with no distribution. */
  openAgentUpdate: Updater | null
  /** What a project's page and row say of it beside its runs (#1500): what needs fixing there, and why its data stays here. */
  projectState: ProjectStateReader
}

/** An RPC as whoever calls it sees it: without what it acts through, which the dashboard gives. */
export type RpcCall<F extends (...args: never[]) => unknown> = (...args: Parameters<F> extends [unknown, ...infer A] ? A : []) => ReturnType<F>

/** The projects every RPC resolves a project id against: the global registry. */
export function contextProjects(): ProjectsProvider {
  return defaultProjectsProvider()
}

/** The workspace path for a project id, or undefined when no project has that id. */
export function resolveProjectPath(projectId: string): Promise<string | undefined> {
  return contextProjects().resolvePath(projectId)
}

/**
 * A project as sessions are asked about it, by its id: its name and folder off the list, the sessions
 * with no project none. Undefined for an id no project has.
 */
export async function contextProject(projectId: string): Promise<{ project: ProjectRef | undefined } | undefined> {
  if (projectId === SESSIONS_ID) return { project: undefined }
  const listed = (await contextProjects().list().catch(() => [])).find(project => project.id === projectId)
  return listed ? { project: { id: listed.id, name: listed.name, dir: listed.path } } : undefined
}

/**
 * The checkout a call should act on: a run's own while it has one (#738/#749), else
 * the project's folder. A run reads and writes inside its checkout, so anything addressed at a
 * run resolves here; once the checkout is gone, the project's own state is the sane thing to act on.
 */
export async function resolveAgentPath({ sessions }: Pick<DashboardContext, 'sessions'>, projectId: string, agentId?: string): Promise<string | undefined> {
  const cwd = await resolveProjectPath(projectId)
  if (!cwd || !agentId) return cwd
  const at = await contextProject(projectId)
  if (!at) return cwd
  const [run] = await sessions.list(at.project, { ids: [agentId] }).catch(() => [])
  return run?.checkout ?? cwd
}

/** A listed project's runs, or with none the sessions with no project. */
export function contextRuns({ sessions }: Pick<DashboardContext, 'sessions'>, project: { id: string; name: string; path: string } | undefined): Promise<AgentMeta[]> {
  return readRuns(sessions, project ? { id: project.id, name: project.name, dir: project.path } : undefined)
}
