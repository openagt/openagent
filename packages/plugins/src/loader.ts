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
  /** The package the module is the Node part of, when the distribution lists it by its package. */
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
  /** The enabled plugins this run goes without, by name: it gets none of their skills and none of their steps. A core module named here is still on. */
  without?: string[]
  /**
   * The plugins this leg goes with, by name, switched on where the run is or not: it
   * gets their skills and their steps. A scheduler's row that resumes
   * a run of another project brings its own plugin so (#2770). One named in `without` too goes without.
   */
  with?: string[]
}

/** A session's options, as far as they say which plugins it has: what {@link Plugins.on} is asked with. */
export interface RunPlugins {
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
 * which is also the one where no project is named, such as a session with no project), and, for a run,
 * not among the plugins the run goes without. A core module is always on.
 *
 * What a module gives a package is that package's to call, on the modules {@link Plugins.on}. A function that
 * throws is told to `onError` ({@link Plugins.report}), and the others go on: one module never takes the app down.
 */
export interface Plugins {
  /** The modules, in the distribution's order. */
  readonly modules: readonly ModuleDefinition[]
  readonly settings: Settings
  module(name: string): ModuleDefinition | undefined
  /** The module the distribution's package `name` is the Node part of; none for a package without one. */
  ofPackage(name: string): ModuleDefinition | undefined
  /** The package the module `name` is the Node part of; none for a module the distribution lists by itself. */
  packageOf(name: string): string | undefined
  /** Whether a module is on: always for a core module; for a plugin, its Enabled row, in `project` for one kept per project. */
  enabled(name: string, project?: ProjectRef): Promise<boolean>
  /**
   * The modules on, in the distribution's order: every core module, and each plugin whose Enabled row is
   * on, in `project` for one kept per project; with none, as every project has them; for a run with
   * `options`, without the plugins it goes without. Each scope's rows are read once for all of them.
   *
   * A package calls the functions they give it by naming their type, `on<SessionPlugin>()`: a module
   * that gives it none has none of its keys.
   */
  on<Gives = unknown>(project?: ProjectRef, options?: RunPlugins): Promise<(ModuleDefinition & Partial<Gives>)[]>
  /**
   * Save a plugin's Enabled row: for one kept per project, in `project`, else in every project
   * that has no row of its own. A project switched to what every project has follows it again. The
   * row alone: the plugins it needs, and its work, are switched with it by the dashboard's switch.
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
  const isOn = async (module: ModuleDefinition, rows: Settings, project?: ProjectRef, options?: RunPlugins): Promise<boolean> =>
    !module.plugin || (!options?.plugins?.without?.includes(module.name) && (options?.plugins?.with?.includes(module.name) === true || (await enabled(module.name, project, rows))))

  return {
    modules,
    settings,
    module: name => byName.get(name),
    ofPackage: name => byPackage.get(name),
    packageOf: name => entries.find(entry => entry.module.name === name)?.package,
    enabled,
    async on<Gives>(project?: ProjectRef, options?: RunPlugins) {
      const rows = settingsIn(readingOnce(store))
      const flags = await Promise.all(modules.map(module => isOn(module, rows, project, options)))
      return modules.filter((_, i) => flags[i]) as (ModuleDefinition & Partial<Gives>)[]
    },
    async setEnabled(name, on, project) {
      const module = byName.get(name)
      const setting = switches.get(name)
      if (!module || !setting) throw new Error(module ? `${name} is a core module, always on` : `No module is named ${name}`)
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
    if (on !== undefined && module.plugin === undefined) throw new Error(`${name} is a core module, always on: only a plugin starts on or off`)
  }
}

/**
 * A package, as a distribution lists it. Its Node part, when it has one, is its `./module` entry,
 * which default-exports the module; a package with only a UI part (`./dashboard`) or a skill's
 * text has none, and those parts are read by what uses them, such as the dashboard.
 */
export interface DistributionPackage {
  package: string
  /** For a plugin: it starts enabled, until a person switches it off. */
  on?: boolean
}

/** What a distribution lists: a module's package, or a module already loaded (a demo's fakes). */
export type DistributionItem = DistributionPackage | DistributionEntry

/**
 * A distribution's modules, from what it lists: a package's `./module` entry, imported with
 * `load`, or a module as it is given. The distribution passes its own `import`, so the packages
 * resolve from its dependencies: they are not this package's. A package `hasModule` says has no
 * Node part brings no module.
 */
export async function loadModules(
  items: readonly DistributionItem[],
  load: (specifier: string) => Promise<unknown>,
  hasModule: (name: string) => boolean = () => true,
): Promise<DistributionEntry[]> {
  const entries = await Promise.all(
    items.map(async (item): Promise<DistributionEntry | undefined> => {
      if ('module' in item) return item
      const { package: name, on } = item
      if (!hasModule(name)) return undefined
      const exported = await load(`${name}/module`)
      const module = typeof exported === 'object' && exported !== null ? (exported as { default?: unknown }).default : undefined
      if (typeof module !== 'object' || module === null || typeof (module as { name?: unknown }).name !== 'string') {
        throw new Error(`${name}/module default-exports no module: export default defineModule({ ... })`)
      }
      return { module: module as ModuleDefinition, package: name, ...(on !== undefined ? { on } : {}) }
    }),
  )
  return entries.filter(entry => entry !== undefined)
}

/** Load a distribution's modules from what it lists ({@link loadModules}). */
export async function loadDistribution(items: readonly DistributionItem[], load: (specifier: string) => Promise<unknown>, opts: LoadOptions = {}): Promise<Plugins> {
  return createPlugins(await loadModules(items, load), opts)
}

/**
 * Where a distribution hands itself down to the processes it starts, such as a run's own: the
 * path of its file, which default-exports what it lists ({@link DistributionItem}).
 */
export const DISTRIBUTION_ENV = 'OPENAGENT_DISTRIBUTION'

/**
 * The distribution handed down in `env` ({@link DISTRIBUTION_ENV}), loaded: what a process does once, as it starts,
 * and hands to all that needs the plugins (#3194). Each package is resolved from the distribution file's own place, as
 * the distribution resolves it; one whose `exports` has no `./module` has no Node part. None when none was handed down.
 */
export async function loadHandedDown(env: NodeJS.ProcessEnv = process.env, opts: LoadOptions = {}): Promise<Plugins | undefined> {
  const file = env[DISTRIBUTION_ENV]
  if (!file) return undefined
  const items = await distributionItems(file)
  const withModule = new Set<string>()
  for (const item of items) {
    if ('module' in item) continue
    const { exports } = JSON.parse(await readFile(join(await packageDirOf(file, item.package), 'package.json'), 'utf8')) as { exports?: unknown }
    if (typeof exports === 'object' && exports !== null && Object.hasOwn(exports, './module')) withModule.add(item.package)
  }
  const require = createRequire(file)
  return createPlugins(await loadModules(items, specifier => import(pathToFileURL(require.resolve(specifier)).href), name => withModule.has(name)), opts)
}

/** What the distribution file at `file` lists: its default export. Throws for a file that exports no list. */
export async function distributionItems(file: string): Promise<readonly DistributionItem[]> {
  const exported = ((await import(pathToFileURL(file).href)) as { default?: unknown }).default
  if (!Array.isArray(exported)) throw new Error(`${file} default-exports no distribution: a list of its packages and modules`)
  return exported as DistributionItem[]
}

/**
 * Where the package `name` is installed, as the distribution file at `file` resolves it: its
 * directory, symlinks resolved, found whatever the package's `exports` lets through. Throws for
 * a package that is not installed there.
 */
export async function packageDirOf(file: string, name: string): Promise<string> {
  for (const dir of createRequire(file).resolve.paths(name) ?? []) {
    const found = await realpath(join(dir, name)).catch(() => undefined)
    if (found !== undefined && (await readFile(join(found, 'package.json')).then(() => true, () => false))) return found
  }
  throw new Error(`${name}, which the distribution ${file} lists, is not installed beside it`)
}
