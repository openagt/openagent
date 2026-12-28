import { basename, resolve } from 'node:path'
import { stat } from 'node:fs/promises'
import { type Hooks, sessionsHome } from '@openagt/hooks'
import { readRunEvents } from './store/index.js'
import type { StartedInResult } from './dashboard/types.js'
import { liveScreen } from './screens.js'
import { errorMessage } from './error-message.js'
import { listProjects } from './distribution-hooks.js'
import { projectAddresses, SESSIONS_ID } from './project-address.js'
import type { Sessions } from './sessions.js'

/**
 * What the daemon does for a project (#393): find the project the folder `openagent` was typed in
 * is, and where a session's screen answers. Split from daemon.ts so that file reads as the daemon's
 * lifecycle (ports, boot, shutdown). Adding and removing a project is the projects module's; starting
 * a session, the sessions module's.
 */

/** Inputs to {@link createProjectRuntime}. */
export interface ProjectRuntimeOptions {
  /** Env for the registry lookups (#393). */
  env: NodeJS.ProcessEnv
  /** This computer's sessions. */
  sessions: Pick<Sessions, 'list' | 'events'>
  /** What makes the folder `openagent` was typed in a project: the distribution's modules (`app.lifecycle`). */
  folderGiven?: Hooks['folderGiven']
}

/** The per-project surface the dashboard drives, plus its teardown. */
export interface ProjectRuntime {
  /**
   * The folder `openagent` was started in, made a project by the modules (`folderGiven`, the
   * projects module's): the listed project that holds it, or the repository it is in, added; none
   * outside a repository. Asked in-process by the daemon that starts there, and over RPC
   * (`sendStartedAgain`) by a second `openagent` that finds the dashboard running already.
   */
  onStartedIn: (folder: string) => Promise<StartedInResult | undefined>
  /** Where the live screen of a run on this computer answers, as its diary names it; nothing when
   *  the run has none: it opened no screen, closed it, or ended. */
  screenOf: (projectId: string, agentId: string) => Promise<string | undefined>
}

/** The daemon's per-project runtime (#393). */
export function createProjectRuntime({ env, sessions, folderGiven = async () => undefined }: ProjectRuntimeOptions): ProjectRuntime {
  const onStartedIn = async (folder: string): Promise<StartedInResult | undefined> => {
    const given = await folderGiven(resolve(folder)).then(
      found => found,
      (err: unknown) => ({ error: errorMessage(err) }),
    )
    if (given === undefined) return undefined
    if ('error' in given) return { ok: false, error: given.error }
    // The address the page writes: by the projects it lists, those whose folder is there, in the
    // registry's order. A module's page words are the browser's alone, so a folder named as one
    // (`logs`) is printed by its name where the page shows its id; both open it.
    const listed = await listProjects(env)
    const present = await Promise.all(listed.map(async project => ((await stat(project.path).then(s => s.isDirectory(), () => false)) ? [project.id] : [])))
    const { project, added } = given
    return { ok: true, id: project.id, path: project.dir, added, address: projectAddresses(present.flat(), []).addressOf(project.id) }
  }

  // A screen is on this computer's loopback, and lives while its run has a checkout: a finished
  // run's events name none that answers, so they are not read.
  const screenOf = async (project: string, agentId: string): Promise<string | undefined> => {
    const projectCwd = project === SESSIONS_ID ? sessionsHome(env) : (await listProjects(env)).find(record => record.id === project)?.path
    if (!projectCwd) return undefined
    const run = { id: agentId, ...(project === SESSIONS_ID ? {} : { project: { id: project, name: basename(projectCwd), dir: projectCwd } }) }
    if ((await sessions.list(run.project, { ids: [agentId] }).catch(() => []))[0]?.checkout === undefined) return undefined
    const events = await readRunEvents(sessions, run).catch(() => undefined)
    return events ? liveScreen(events) : undefined
  }

  return { onStartedIn, screenOf }
}
