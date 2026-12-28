import { contextPreferences, contextProjectState, contextProjects, contextRuns, contextStartedIn, resolveAgentPath, resolveProjectPath } from './context.js'
import { openInApp, type OpenResult, type OpenTarget } from '../dashboard/open-in-app.js'
import type { Preferences } from '../registry.js'
import { openagentVersion } from '../version.js'
import { lastActivityOf, type ProjectSummary } from '../dashboard/projects.js'
import type { StartedInResult } from '../dashboard/types.js'

// The Projects sidebar behind the new dashboard (#405): the list of projects the projects module
// keeps (`PROJECTS`) — id, path, name, last activity. The live event stream is its
// own endpoint rather than a call (`GET /_rpc/events`).
//
// Each project also carries when it was last active, read from its runs here and nowhere else a
// project is looked up; what the person has to fix there (#1500), what the modules on in it
// say needs setting up; and what they note
// under its name where nothing is wrong: that it is not activated, say. Both ride this list rather than a read of their own because the
// list is what every project surface already polls, so an error reaches the sidebar dot and the
// project's banner with nothing new to subscribe to.
export async function onProjects(): Promise<ProjectSummary[]> {
  const state = contextProjectState()
  return Promise.all(
    (await contextProjects().list()).map(async project => {
      const [{ errors, notes }, lastActivityAt] = await Promise.all([state(project), contextRuns(project).then(lastActivityOf, () => undefined)])
      return { ...project, ...(lastActivityAt !== undefined ? { lastActivityAt } : {}), ...(errors.length > 0 ? { errors } : {}), ...(notes.length > 0 ? { notes } : {}) }
    }),
  )
}

/**
 * A second `openagent` started while this dashboard listens on its port (#2141): it serves
 * nothing itself, and hands over the folder it was started in. The answer says which OpenAgent
 * runs here, and the project that holds the folder, else the repository it is in, added; no
 * project outside a repository. A page's own call is answered the same, and adds no more than Add
 * project.
 */
export async function sendStartedAgain(folder: string | null): Promise<{ version: string; project?: StartedInResult }> {
  const startedIn = contextStartedIn()
  const version = openagentVersion()
  if (typeof folder !== 'string' || !folder.trim()) return { version }
  const project = await startedIn(folder)
  return project ? { version, project } : { version }
}

/**
 * Open a project in the OS file manager or an editor (#490). Localhost-only: the daemon
 * spawns a local command against the project's own registered path. A project with no folder
 * here returns an error rather than spawning anything.
 *
 * With a `agentId` it opens that session's own checkout instead (#798) — the whole point of
 * opening it is to look at what the agent is doing, which is not in the project's tree.
 */
export async function sendOpenInApp(projectId: string, target: OpenTarget, agentId?: string): Promise<OpenResult> {
  const cwd = agentId ? await resolveAgentPath(projectId, agentId) : await resolveProjectPath(projectId)
  if (!cwd) return { ok: false, error: 'this project has no local path on this server' }
  // #727: honour the stored editor preference; absent falls back to $OPENAGENT_EDITOR, then `code`.
  const editor =
    target === 'editor' ? (await contextPreferences().read().catch((): Preferences => ({}))).editor : undefined
  return openInApp(cwd, target, undefined, editor)
}
