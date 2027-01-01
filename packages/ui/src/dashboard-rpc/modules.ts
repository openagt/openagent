import { contextProjects, resolveProjectPath, type DashboardContext } from './context.js'
import { SESSIONS_ID } from '../project-address.js'
import { findProjectModule, readComputerModules, readProjectModules, runModuleCommand as runSession, type ModuleCommandResult } from '../project-modules.js'
import { broughtModuleUrl, computerModuleUrl, moduleUrl, versionedModuleUrl } from '../dashboard/module-serve.js'
import { readsOf } from '../dashboard/module-host.js'
import { keptRead } from '../dashboard/kept-reads.js'
import { callerNow } from '@openagt/team'

export type { ModuleCommandResult } from '../project-modules.js'

/** One module as the dashboard loads it: where its module is, and which projects have it. */
export interface DashboardModule {
  /** The package that brings it. */
  package: string
  /** The URL of its browser module, served from the first project that has it, or from OpenAgent's own copy for one of the computer's, with its file's version: a browser keeps it for good. */
  url: string
  /** The registered projects whose packages include it, in the registry's order; none for one of the computer's. */
  projects: string[]
  /** Set for one the sessions with no project have: a module of every project's, or a plugin every project has. */
  sessions?: true
  /** Set for one of the computer's packages: what it keeps is the person's, in their home folder, and no project's. */
  computer?: true
  /** The functions of its server part that only read (`@openagt/ui/rpc`): a page asks each once at a time, however many of its parts ask. */
  reads: string[]
}

/**
 * Every module the dashboard loads (#1774), one per package. First the computer's, which are
 * there with no project added. Then every module whose pages a registered project shows, with
 * the projects that show them, and those the sessions with no project have: with no project picked the sidebar and the pages are every
 * project's, and the dashboard narrows them itself to a picked project's. A package several
 * projects install is loaded once, from
 * the first of them in the registry's order; its page then reads each project through that
 * project's own command. A project that cannot be read contributes nothing.
 */
export function onModules(): Promise<DashboardModule[]> {
  // A page's first read: the last answer stands in while a slow one is read (kept-reads.ts). A module switched on here is a change, which is waited for.
  return keptRead(`onModules:${callerNow()?.login ?? ''}`, readModules)
}

async function readModules(): Promise<DashboardModule[]> {
  const byPackage = new Map<string, DashboardModule>()
  for (const module of await readComputerModules().catch(() => [])) {
    byPackage.set(module.package, { package: module.package, url: await versionedModuleUrl(computerModuleUrl(module), module), projects: [], computer: true, reads: await readsOfModule(module) })
  }
  for (const project of await contextProjects().list()) {
    const modules = await readProjectModules(project.path).catch(() => [])
    for (const module of modules) {
      const known = byPackage.get(module.package)
      if (known) known.projects.push(project.id)
      else byPackage.set(module.package, { package: module.package, url: await versionedModuleUrl(moduleUrl(project.id, module), module), projects: [project.id], reads: await readsOfModule(module) })
    }
  }
  // The sessions with no project have what a project has that has no plugin switched of its own, from the
  // first project that has it, else from OpenAgent's own copy.
  const sessions = await contextProjects()
    .resolvePath(SESSIONS_ID)
    .catch(() => undefined)
  for (const module of sessions !== undefined ? await readProjectModules(sessions).catch(() => []) : []) {
    const known = byPackage.get(module.package)
    if (known?.computer) continue
    if (known) known.sessions = true
    else byPackage.set(module.package, { package: module.package, url: await versionedModuleUrl(broughtModuleUrl(module), module), projects: [], sessions: true, reads: await readsOfModule(module) })
  }
  return [...byPackage.values()]
}

/** The functions of a module's server part that only read: none without one. */
function readsOfModule(module: { server?: string }): Promise<string[]> {
  return module.server ? readsOf(module.server) : Promise.resolve([])
}

/**
 * Run one of a module package's commands in one project and answer its JSON output: how a module
 * reads (and changes) its own data. Refused for an unknown project and for a package that is not a
 * module of that project, so a page can run only its own package's commands, never an arbitrary
 * program.
 *
 * `input` is what the command reads on standard input: a whole file an action writes, a ticket say.
 */
export async function runModuleCommand(_ctx: DashboardContext, projectId: string, pkg: string, args: string[], command?: string | null, input?: string | null): Promise<ModuleCommandResult> {
  const root = await resolveProjectPath(projectId)
  if (!root) return { ok: false, error: 'unknown project' }
  if (!Array.isArray(args)) return { ok: false, error: 'arguments must be a list' }
  const module = await findProjectModule(root, pkg)
  if (!module) return { ok: false, error: `${pkg} brings no module to this project` }
  return runSession(root, module, args, typeof command === 'string' ? command : undefined, typeof input === 'string' ? input : undefined)
}
