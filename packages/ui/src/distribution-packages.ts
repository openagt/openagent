import { join } from 'node:path'
import { DISTRIBUTION_ENV, distributionItems, isComputers, type DistributionItem, type ModuleDefinition, type PluginInfo, type ProjectRef } from '@openagt/plugins'
import { projectId } from '@openagt/projects'
import { readManifest } from '@openagt/command'
import type { ProjectPackage } from './package-command.js'
import { distributionApp, projectRefAt } from './distribution-app.js'

/**
 * The packages the dashboard brings (#2394): the ones its distribution lists and the modules those depend on, resolved from the
 * distribution's own install (`@openagt/dashboard`'s), so a project installs nothing for them and
 * an empty folder starts an agent and shows it. Each comes through the same contract, its module.
 * A plugin's package is there only where its Enabled row is on (`@openagt/plugins`). Nothing in `ui` names a
 * package, and a project's own dependencies bring none.
 */

/** What the dashboard's distribution lists: its packages, and modules as they are given (a demo's fakes): with its package named, the rest of that package is read as the package's own. */
export type DashboardDistribution = readonly DistributionItem[]

/** The distribution's packages as read last, by the file they were read off. */
let read: { file: string; packages: Promise<ProjectPackage[]> } | undefined

/**
 * Every package of the distribution handed down to this process ({@link DISTRIBUTION_ENV}), in
 * its order, read once per distribution; none when none was handed down.
 */
export function distributionPackages(env: NodeJS.ProcessEnv = process.env): Promise<ProjectPackage[]> {
  const file = env[DISTRIBUTION_ENV] ?? ''
  if (read?.file !== file) read = { file, packages: file ? readPackages(file) : Promise.resolve([]) }
  return read.packages
}

/** The distribution's plugins, in its order, each with what its package says it is. */
export async function distributionPlugins(): Promise<{ module: ModuleDefinition & { plugin: PluginInfo }; description: string }[]> {
  const { plugins } = await distributionApp()
  return (await distributionPackages()).flatMap(pkg => {
    const module = plugins.ofPackage(pkg.name)
    if (!module?.plugin) return []
    return [{ module: module as ModuleDefinition & { plugin: PluginInfo }, description: typeof pkg.manifest.description === 'string' ? pkg.manifest.description : '' }]
  })
}

async function readPackages(file: string): Promise<ProjectPackage[]> {
  const packages: ProjectPackage[] = []
  for (const { package: name, dir } of await distributionItems(file)) {
    if (name === undefined || dir === undefined) continue
    const manifest = await readManifest(join(dir, 'package.json'))
    if (!manifest) throw new Error(`${name}, which the distribution ${file} runs, has no package.json that reads`)
    packages.push({ name, dir, manifest })
  }
  return packages
}

/** The packages whose module is on, in `project` for a plugin kept per project: this computer's, or every project's. */
async function onPackages(computers: boolean, project?: ProjectRef): Promise<ProjectPackage[]> {
  const { plugins } = await distributionApp()
  const on = new Set(await plugins.on(project))
  return (await packagesFor(computers)).filter(pkg => on.has(plugins.ofPackage(pkg.name)!))
}

/** This computer's packages, or every project's, a plugin's off everywhere too. */
async function packagesFor(computers: boolean): Promise<ProjectPackage[]> {
  const { plugins } = await distributionApp()
  return (await distributionPackages()).filter(pkg => isComputers(plugins.ofPackage(pkg.name)!) === computers)
}

/**
 * The packages of the distribution the project at `root` has: every project's, a plugin's where
 * it is on in the project. Read each time, so a plugin switched a moment ago counts at once.
 * None of the computer's: no project has those.
 */
export async function packagesOf(root: string): Promise<ProjectPackage[]> {
  return onPackages(false, await projectRefAt(projectId(root), root))
}

/**
 * Every package of the distribution a project can have, a plugin's off everywhere too: the copy a
 * module's page is served from on a computer where no project of its own has the module.
 */
export function projectsPackages(): Promise<ProjectPackage[]> {
  return packagesFor(false)
}

/** The packages that are this computer's (`isComputers`), a plugin's where it is on. */
export function computerPackages(): Promise<ProjectPackage[]> {
  return onPackages(true)
}
