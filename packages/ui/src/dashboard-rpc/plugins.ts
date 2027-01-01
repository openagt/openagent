import { errorMessage } from '../error-message.js'
import { type ModuleDefinition, type PluginInfo, type ProjectRef, projectRefAt } from '@openagt/plugins'
import { distributionPlugins } from '../distribution-packages.js'
import { distributionApp, listedProjects } from '../distribution-app.js'
import { resolveProjectPath, type DashboardContext } from './context.js'

// Settings › Plugins (#2394): every plugin of the distribution with its Enabled row, the person's
// switch. One kept per project is switched for every project, and a project can differ, in its own
// Plugins; one kept per person or per computer has the one switch. A plugin is
// called only where it is on: its pages, its data, its skills and its steps come and go with the switch.

/** A plugin, as Settings › Plugins lists it. */
export interface PluginRow {
  /** Its module's name: what its Enabled row and a session's picks name it by. */
  name: string
  /** Its name as a person reads it. */
  label: string
  /** What it does. */
  about: string
  on: boolean
}

/** A plugin kept per project, as every project has it, and the projects that differ. */
export interface EveryProjectRow extends PluginRow {
  /** The projects where it is the other way, by their ids. */
  differs: string[]
}

/** A plugin kept per project, as one project has it. */
export interface ProjectPluginRow extends PluginRow {
  /** Whether it is on in every project: the project differs where its own says otherwise. */
  everywhere: boolean
}

export interface Plugins {
  /** The ones kept per project. */
  projects: EveryProjectRow[]
  /** The ones kept per person or per computer. */
  computer: PluginRow[]
}

type Plugin = { module: ModuleDefinition & { plugin: PluginInfo }; description: string }

const perProject = ({ module }: Plugin): boolean => module.plugin.scope === 'project'

const rowOf = ({ module, description }: Plugin, on: ReadonlySet<ModuleDefinition>): PluginRow => ({
  name: module.name,
  label: module.plugin.label ?? module.name,
  about: module.plugin.about ?? description,
  on: on.has(module),
})

/** The modules on in `project`; with none, as every project has them. */
async function modulesOn(project?: ProjectRef): Promise<ReadonlySet<ModuleDefinition>> {
  return new Set(await (await distributionApp()).plugins.on(project))
}

/** Every plugin, in the distribution's order: what Settings › Plugins lists. */
export async function onPlugins(): Promise<Plugins> {
  const [plugins, everywhere, projects] = await Promise.all([distributionPlugins(), modulesOn(), listedProjects()])
  const there = await Promise.all(projects.map(async project => ({ id: project.id, on: await modulesOn(project) })))
  return {
    projects: plugins.filter(perProject).map(plugin => ({
      ...rowOf(plugin, everywhere),
      differs: there.filter(project => project.on.has(plugin.module) !== everywhere.has(plugin.module)).map(project => project.id),
    })),
    computer: plugins.filter(plugin => !perProject(plugin)).map(plugin => rowOf(plugin, everywhere)),
  }
}

/** The plugins kept per project, each as it is in the project `projectId`; `null` for a project that is not on this computer. */
export async function onProjectPlugins(_ctx: DashboardContext, projectId: string): Promise<ProjectPluginRow[] | null> {
  const cwd = await resolveProjectPath(projectId)
  if (!cwd) return null
  const [plugins, everywhere, there] = await Promise.all([distributionPlugins(), modulesOn(), projectRefAt(projectId, cwd).then(modulesOn)])
  return plugins.filter(perProject).map(plugin => ({ ...rowOf(plugin, there), everywhere: everywhere.has(plugin.module) }))
}

/**
 * Switch the plugin `name` on or off: one kept per project in the project `projectId`, else in
 * every project that has none of its own; any other where it is kept. A project switched to what
 * every project has follows them again.
 */
export async function sendSwitchPlugin(_ctx: DashboardContext, name: string, on: boolean, projectId?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (typeof name !== 'string' || typeof on !== 'boolean') return { ok: false, error: 'A plugin is switched on or off by its name.' }
  let project: ProjectRef | undefined
  if (projectId !== undefined) {
    const cwd = await resolveProjectPath(projectId)
    if (!cwd) return { ok: false, error: 'That project is not on this computer.' }
    project = await projectRefAt(projectId, cwd)
  }
  try {
    await (await distributionApp()).switchPlugin(name, on, project)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}
