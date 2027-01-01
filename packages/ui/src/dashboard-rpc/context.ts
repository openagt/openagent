import { defaultProjectsProvider, type ProjectsProvider } from '../dashboard/projects.js'
import type { App } from '../app.js'
import type { PreferencesStore } from '../registry.js'
import type { Updater } from '../update/updater.js'
import type { ProjectStateReader } from '../project-state.js'
import type { StartedInResult } from '../dashboard/types.js'

/** Wired by OpenAgent so `sendStartedAgain` can find or add the project a second `openagent` was started in. */
export type StartedInHandler = (folder: string) => StartedInResult | undefined | Promise<StartedInResult | undefined>


/**
 * What every RPC acts through, its first parameter: OpenAgent's own, made once as it comes up.
 *
 * Every field is required (D3). These used to be optional because three hosts served this same
 * surface — OpenAgent, a per-session foreground dashboard, and a public relay — each wiring a
 * different subset, so every RPC carried an "absent capability" branch and the client rendered a
 * degradation matrix. There is one host now, and it wires all of it.
 */
export interface DashboardContext {
  startedIn: StartedInHandler
  /** The app, as its modules take part in it. */
  app: App
  /** The user-preferences store (#410), over the registry file. */
  preferences: PreferencesStore
  /** OpenAgent's own update (#2452), from GitHub main or npm's releases as it is installed; null when it runs with no distribution. */
  openAgentUpdate: Updater | null
  /** What a project's page and row say of it beside its sessions (#1500): what needs fixing there, and why its data stays here. */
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
