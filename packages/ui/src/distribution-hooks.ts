import { stat } from 'node:fs/promises'
import { projectNameOf, repositoryAddress } from '@openagt/git'
import { createHooks, DISTRIBUTION_ENV, loadHandedDown, type Hooks, type ProjectRef, type Settings } from '@openagt/hooks'
import { PROJECTS, type ProjectRecord } from '@openagt/projects'
import { SESSIONS_ID } from './project-address.js'
import type { RunRef } from './sessions.js'
import { contextSessions } from './dashboard-rpc/context.js'
import { createApp, type App } from './app.js'

/**
 * The app the dashboard runs (#2394), of its modules: those of the distribution handed down to its process
 * (`@openagt/dashboard`'s, or its demo's), each package resolved from the distribution's own
 * install. `ui` has none of its own.
 */
async function loadApp(env: NodeJS.ProcessEnv): Promise<App> {
  const modules = await loadHandedDown(env)
  if (!modules) throw new Error(`the dashboard runs the modules of a distribution, and none was handed to it (${DISTRIBUTION_ENV}): start it with a distribution's openagent command, such as @openagt/dashboard's`)
  return createApp(createHooks(modules), { projects: () => listedProjects(env), runs: project => contextSessions().list(project) })
}

/** The projects on this computer's list, as `projects` keeps it (`PROJECTS`): read through the distribution's settings. */
export async function listProjects(env: NodeJS.ProcessEnv = process.env): Promise<ProjectRecord[]> {
  return (await distributionSettings(env)).get(PROJECTS)
}

/** The projects on this computer's list whose folder is there, as a module's life is told them: one whose folder is gone has nothing to run in. */
export async function listedProjects(env: NodeJS.ProcessEnv = process.env): Promise<ProjectRef[]> {
  const listed = await listProjects(env)
  const there = await Promise.all(listed.map(async project => ((await stat(project.path).then(s => s.isDirectory(), () => false)) ? [await projectRefAt(project.id, project.path)] : [])))
  return there.flat()
}

/** The app this process runs, by the distribution file it was loaded from. */
let loaded: { file: string | undefined; app: Promise<App> } | undefined

/**
 * The app of the distribution handed down to this process, loaded once for each distribution
 * file: the daemon's, and its calls' (what needs the person, a module's function).
 */
export function distributionApp(env: NodeJS.ProcessEnv = process.env): Promise<App> {
  const file = env[DISTRIBUTION_ENV]
  if (loaded && loaded.file === file) return loaded.app
  const app = loadApp(env)
  // A distribution that did not load is tried again at the next call, not kept as its answer.
  app.catch(() => {
    if (loaded?.app === app) loaded = undefined
  })
  loaded = { file, app }
  return app
}

/** The modules of the distribution handed down to this process, and which are on. */
export async function distributionHooks(env: NodeJS.ProcessEnv = process.env): Promise<Hooks> {
  return (await distributionApp(env)).hooks
}

/** The settings of the distribution handed down to this process: read and saved through its store. */
export async function distributionSettings(env: NodeJS.ProcessEnv = process.env): Promise<Settings> {
  return (await distributionHooks(env)).settings
}

/** The project at `dir`, as a module is given it: its name and its repository's address read off its clone. */
export async function projectRefAt(id: string, dir: string): Promise<ProjectRef> {
  const remote = await repositoryAddress(dir)
  return { id, name: await projectNameOf(dir), dir, ...(remote !== undefined ? { remote } : {}) }
}

/** A run of the project `projectId`, at `dir`, as sessions are asked about it: a session with no project names none. */
export async function runRefAt(projectId: string, dir: string, id: string): Promise<RunRef> {
  return projectId === SESSIONS_ID ? { id } : { id, project: await projectRefAt(projectId, dir) }
}
