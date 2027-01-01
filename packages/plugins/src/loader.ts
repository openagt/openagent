import { readFile, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { localStore, scopeKey, type Store } from '@openagt/local-data'
import { MODULE_NAME, type ModuleDefinition } from './module.js'
import type { ProjectRef } from './project-ref.js'
import { enabledSetting, ownEnabledSetting, SETTING_SCOPES, settingsIn, type Setting, type Settings } from './settings.js'

/** A module, as a distribution lists it. */
export interface DistributionEntry {
  module: ModuleDefinition
  /** For a plugin: it starts enabled, until a person switches it off. */
  on?: boolean
  /** The module's package, when the distribution lists it by its package. */
  package?: string
}

/** A function a module gives a package that threw: the package went on without what it would have given. */
export interface PluginError {
  module: string
  /** Where it threw: `ui.attention`, `ui.lifecycle.started`… */
  call: string
  error: unknown
}

/** The loader's own slice of a session's options. */
export interface PluginsOptions {
  /** The enabled plugins this session goes without, by name: it gets none of their skills and none of their steps. A module with no switch named here is still on. */
  without?: string[]
  /**
   * The plugins this leg goes with, by name, switched on where the session is or not: it
   * gets their skills and their steps. A scheduler's row that resumes
   * a session of another project brings its own plugin so (#2770). One named in `without` too goes without.
   */
  with?: string[]
}

/** A session's options, as far as they say which plugins it has: what {@link Plugins.on} is asked with. */
export interface SessionPlugins {
  plugins?: PluginsOptions
}

export interface LoadOptions {
  /** Where the settings are kept, for a test: the files on this computer without it. */
  store?: Store
  /** Told of each function that threw. Without it, the error goes to stderr. */
  onError?: (error: PluginError) => void
}

/**
 * A distribution's modules, loaded: which are on, and their settings. A plugin is on by its Enabled row
 * (per person, per computer, or, for one kept per project, the project's own, else every project's,
 * which is also the one where no project is named, such as a session with no project), and, for a session,
 * not among the plugins the session goes without. A module with no switch is always on.
 *
 * What a module gives a package is that package's to call, on the modules {@link Plugins.on}. A function that
 * throws is told to `onError` ({@link Plugins.report}), and the others go on: one module never takes the app down.
 */
export interface Plugins {
  /** The modules, in the distribution's order. */
  readonly modules: readonly ModuleDefinition[]
  readonly settings: Settings
  module(name: string): ModuleDefinition | undefined
  /** The module of the distribution's package `name`. */
  ofPackage(name: string): ModuleDefinition | undefined
  /** The package of the module `name`; none for a module the distribution lists by itself. */
  packageOf(name: string): string | undefined
  /** Whether a module is on: always for one with no switch; for a plugin, its Enabled row, in `project` for one kept per project. */
  enabled(name: string, project?: ProjectRef): Promise<boolean>
  /**
   * The modules on, in the distribution's order: every module with no switch, and each plugin whose Enabled row is
   * on, in `project` for one kept per project; with none, as every project has them; for a session with
   * `options`, without the plugins it goes without. Each scope's rows are read once for all of them.
   *
   * A package calls the functions they give it by naming their type, `on<SessionPlugin>()`: a module
   * that gives it none has none of its keys.
   */
  on<Gives = unknown>(project?: ProjectRef, options?: SessionPlugins): Promise<(ModuleDefinition & Partial<Gives>)[]>
  /**
   * Save a plugin's Enabled row: for one kept per project, in `project`, else in every project
   * that has no row of its own. A project switched to what every project has follows it again. The
   * row alone: its work is switched with it by the dashboard's switch.
   */
  setEnabled(name: string, on: boolean, project?: ProjectRef): Promise<void>
  /** Say that a function `module` gives a package threw, `call` naming it (`github.pullRequestMerged`), as `onError` is told of it: the package that called it goes on without it. */
  report(module: string, call: string, error: unknown): void
}

/** What a package calls the functions the modules give it through ({@link Plugins.on}): the dashboard hands it to a module's server part and to what a module gives ui. */
export type PackagePlugins = Pick<Plugins, 'modules' | 'on' | 'report'>

/** Load a distribution's modules. Throws for a distribution that is wrong: a name that is not one, two modules of one name. */
export function createPlugins(entries: readonly DistributionEntry[], opts: LoadOptions = {}): Plugins {
  check(entries)
  const modules = entries.map(entry => entry.module)
  const byName = new Map(modules.map(module => [module.name, module]))
  const byPackage = new Map(entries.flatMap(entry => (entry.package !== undefined ? [[entry.package, entry.module]] : [])))
  const switches = new Map<string, Setting<boolean>>()
  for (const { module, on } of entries) {
    if (!module.plugin) continue
    const { scope } = module.plugin
    switches.set(module.name, enabledSetting(module.name, scope === 'project' ? 'computer' : scope, on ?? false))
  }
  const store = opts.store ?? localStore()
  const settings = settingsIn(store)
  const report = (module: string, call: string, error: unknown): void => {
    if (opts.onError) opts.onError({ module, call, error })
    else console.error(`${module}: ${call} failed`, error)
  }

  /** Whether the module `name` is on, its row read through `rows`. */
  const enabled = async (name: string, project?: ProjectRef, rows: Settings = settings): Promise<boolean> => {
    const module = byName.get(name)
    if (!module?.plugin) return module !== undefined
    try {
      const own = module.plugin.scope === 'project' && project !== undefined ? await rows.get(ownEnabledSetting(name), project) : undefined
      return own ?? (await rows.get(switches.get(name)!))
    } catch (error) {
      report(name, 'enabled', error)
      return false
    }
  }
  const isOn = async (module: ModuleDefinition, rows: Settings, project?: ProjectRef, options?: SessionPlugins): Promise<boolean> =>
    !module.plugin || (!options?.plugins?.without?.includes(module.name) && (options?.plugins?.with?.includes(module.name) === true || (await enabled(module.name, project, rows))))

  return {
    modules,
    settings,
    module: name => byName.get(name),
    ofPackage: name => byPackage.get(name),
    packageOf: name => entries.find(entry => entry.module.name === name)?.package,
    enabled,
    async on<Gives>(project?: ProjectRef, options?: SessionPlugins) {
      const rows = settingsIn(readingOnce(store))
      const flags = await Promise.all(modules.map(module => isOn(module, rows, project, options)))
      return modules.filter((_, i) => flags[i]) as (ModuleDefinition & Partial<Gives>)[]
    },
    async setEnabled(name, on, project) {
      const module = byName.get(name)
      const setting = switches.get(name)
      if (!module || !setting) throw new Error(module ? `${name} has no switch: it is always on` : `No module is named ${name}`)
      if (module.plugin?.scope === 'project' && project !== undefined) {
        await settings.set(ownEnabledSetting(name), on === (await settings.get(setting)) ? undefined : on, project)
      } else {
        await settings.set(setting, on)
      }
    },
    report,
  }
}

/** The store, each file read once while what asks of it goes on: many rows asked at once read each scope's settings once. */
function readingOnce(store: Store): Store {
  const reads = new Map<string, Promise<string | undefined>>()
  return {
    ...store,
    read(scope, path) {
      const key = `${scopeKey(scope)}\0${path}`
      let read = reads.get(key)
      if (!read) reads.set(key, (read = store.read(scope, path)))
      return read
    },
  }
}

function check(entries: readonly DistributionEntry[]): void {
  const names = new Set<string>()
  for (const { module, on } of entries) {
    const name: unknown = module?.name
    if (typeof name !== 'string' || !MODULE_NAME.test(name)) throw new Error(`${JSON.stringify(name)} is no module name: lower-case words joined by dashes`)
    if (names.has(name)) throw new Error(`Two modules are named ${name}`)
    names.add(name)
    if (module.plugin !== undefined && !SETTING_SCOPES.includes(module.plugin.scope)) throw new Error(`${name} keeps its Enabled row nowhere: per person, per computer or per project`)
    if (on !== undefined && module.plugin === undefined) throw new Error(`${name} has no switch: only a plugin starts on or off`)
    if (module.for !== undefined && module.plugin !== undefined) throw new Error(`${name} has a switch, which says whose it is: only a module with no switch says for`)
  }
}

/** A module's package, as a distribution lists it: its `./module` entry default-exports the module. */
export interface DistributionPackage {
  package: string
  /** For a plugin: it starts enabled, until a person switches it off. */
  on?: boolean
}

/** What a distribution lists: a module's package, or a module already loaded (a demo's fakes). */
export type DistributionItem = DistributionPackage | DistributionEntry

/** What a distribution runs: what it lists, and each module those depend on. */
export type RunItem = DistributionItem & {
  /** Where its package is installed, symlinks resolved; none for a module listed by itself. */
  dir?: string
  /** The packages of the modules its package depends on. */
  needs: string[]
}

/**
 * Where a distribution hands itself down to the processes it starts, such as a session's own: the
 * path of its file, which default-exports what it lists ({@link DistributionItem}).
 */
export const DISTRIBUTION_ENV = 'OPENAGENT_DISTRIBUTION'

/**
 * The distribution handed down in `env` ({@link DISTRIBUTION_ENV}), loaded: what a process does once, as it starts,
 * and hands to all that needs the plugins (#3194). None when none was handed down.
 */
export async function loadHandedDown(env: NodeJS.ProcessEnv = process.env, opts: LoadOptions = {}): Promise<Plugins | undefined> {
  const file = env[DISTRIBUTION_ENV]
  if (!file) return undefined
  const items = await distributionItems(file)
  const entries = await Promise.all(items.map(async (item): Promise<DistributionEntry> => ('module' in item ? item : { ...item, module: await loadModule(item.package, item.dir!) })))
  for (const [i, { needs }] of items.entries()) {
    const switched = needs.find(name => entries.find(entry => entry.package === name)?.module.plugin !== undefined)
    if (switched !== undefined) throw new Error(`${entries[i]!.package} depends on ${switched}, which has a switch: only a module no other depends on may be switched off`)
  }
  return createPlugins(entries, opts)
}

/** The module of the package `name`, installed at `dir`. */
async function loadModule(name: string, dir: string): Promise<ModuleDefinition> {
  const { default: module } = (await import(pathToFileURL(createRequire(join(dir, 'package.json')).resolve(`${name}/module`)).href)) as { default?: unknown }
  if (typeof module !== 'object' || module === null || typeof (module as { name?: unknown }).name !== 'string') {
    throw new Error(`${name}/module default-exports no module: export default defineModule({ ... })`)
  }
  return module as ModuleDefinition
}

/**
 * What the distribution file at `file` runs: its default export, a list of packages and modules, in its order, and
 * before each package the modules it depends on that the list does not name (#3284). A package's `dependencies` say
 * which those are, so a distribution lists what it wants, and gets what that takes. Throws for a file that exports no
 * list, and for a package of it that is not installed beside it or is no module's.
 */
export async function distributionItems(file: string): Promise<readonly RunItem[]> {
  const listed = ((await import(pathToFileURL(file).href)) as { default?: unknown }).default
  if (!Array.isArray(listed)) throw new Error(`${file} default-exports no distribution: a list of its packages and modules`)
  /** Whether each package met so far is a module's, by its name: many depend on the same few, and each is looked up once. */
  const met = new Map((listed as DistributionItem[]).map(item => [item.package, true]))
  const items: RunItem[] = []
  const add = async (item: DistributionItem, dir: string, dependencies: object = {}): Promise<void> => {
    const needs: string[] = []
    for (const name of Object.keys(dependencies)) {
      if (!met.has(name)) {
        const found = await installedAt(join(dir, 'package.json'), name)
        met.set(name, found !== undefined && isModule(found.manifest))
        if (found && met.get(name)) await add({ package: name }, found.dir, found.manifest.dependencies)
      }
      if (met.get(name)) needs.push(name)
    }
    items.push({ ...item, dir, needs })
  }
  const installed = await Promise.all((listed as DistributionItem[]).map(item => (item.package !== undefined ? installedAt(file, item.package) : undefined)))
  for (const [i, item] of (listed as DistributionItem[]).entries()) {
    if (item.package === undefined) {
      items.push({ ...item, needs: [] })
      continue
    }
    const found = installed[i]
    if (!found) throw new Error(`${item.package}, which the distribution ${file} lists, is not installed beside it`)
    if (!('module' in item) && !isModule(found.manifest)) throw new Error(`${item.package}, which the distribution ${file} lists, is no module: its package.json exports no ./module`)
    await add(item, found.dir, found.manifest.dependencies)
  }
  return items
}

interface Manifest {
  exports?: unknown
  dependencies?: object
}

/** Whether a package is a module's: its `./module` entry has code to load. `@openagt/ui`'s has types alone, for the modules' pages. */
function isModule({ exports }: Manifest): boolean {
  const entry = typeof exports === 'object' && exports !== null ? (exports as Record<string, unknown>)['./module'] : undefined
  return typeof entry === 'string' || (typeof entry === 'object' && entry !== null && Object.hasOwn(entry, 'default'))
}

/**
 * The package `name` as the file at `from` resolves it: its directory, symlinks resolved, found whatever the
 * package's `exports` lets through, and its package.json. None when it is not installed there.
 */
async function installedAt(from: string, name: string): Promise<{ dir: string; manifest: Manifest } | undefined> {
  for (const at of createRequire(from).resolve.paths(name) ?? []) {
    const dir = await realpath(join(at, name)).catch(() => undefined)
    const text = dir !== undefined ? await readFile(join(dir, 'package.json'), 'utf8').catch(() => undefined) : undefined
    if (dir !== undefined && text !== undefined) return { dir, manifest: JSON.parse(text) as Manifest }
  }
  return undefined
}
