import { resolve } from 'node:path'
import { stat } from 'node:fs/promises'
import type { App } from './app.js'
import type { StartedInResult } from './dashboard/types.js'
import { errorMessage } from './error-message.js'
import { listProjects } from './distribution-app.js'
import { projectAddresses } from './project-address.js'

/**
 * What OpenAgent does for a project (#393): find the project the folder `openagent` was typed in
 * is. Split from openagent.ts so that file reads as OpenAgent's
 * lifecycle (ports, boot, shutdown). Adding and removing a project is `projects`'s; starting
 * a session, the sessions module's.
 */

/** Inputs to {@link createProjectRuntime}. */
export interface ProjectRuntimeOptions {
  /** Env for the registry lookups (#393). */
  env: NodeJS.ProcessEnv
  /** What makes the folder `openagent` was typed in a project. */
  folderGiven?: App['folderGiven']
}

/** The per-project surface the dashboard drives, plus its teardown. */
export interface ProjectRuntime {
  /**
   * The folder `openagent` was started in, made a project (`folderGiven`): the listed project that holds it, or the repository it is in, added; none
   * outside a repository. Asked in-process by the OpenAgent that starts there, and over RPC
   * (`sendStartedAgain`) by a second `openagent` that finds the dashboard running already.
   */
  onStartedIn: (folder: string) => Promise<StartedInResult | undefined>
}

/** OpenAgent's per-project runtime (#393). */
export function createProjectRuntime({ env, folderGiven = async () => undefined }: ProjectRuntimeOptions): ProjectRuntime {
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

  return { onStartedIn }
}
