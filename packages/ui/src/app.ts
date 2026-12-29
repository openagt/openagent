import type { CleanupReport, ProjectRemoval, ProjectsLifecycle } from '@openagt/projects'
import type { Plugins, ModuleDefinition, ProjectRef } from '@openagt/plugins'
import type { LocalSessions } from '@openagt/sessions'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AppContext, AppRoute, AppStopping, AttentionArgs, AttentionItem, GivenFolder, UiPlugin } from './plugin.js'

/** What the app says of itself as it starts its modules ({@link AppContext}). */
export interface AppStart {
  /** Aborted when the app stops. */
  signal: AbortSignal
  url: string
}

/** An item, with the module that said it: the one whose `ui.action` its fix names. */
export interface Attention extends AttentionItem {
  module: string
}

/**
 * What every module on said needs the person, in the distribution's order, and whether each one
 * answered: one that threw gave nothing, so its items are not known to be gone, and a reader that
 * tells new items from old ones takes none of them as gone.
 */
export interface AttentionRead {
  items: Attention[]
  whole: boolean
}

/** A route of a module's (`AppRoute`), as the dashboard's server has it answer: its module is handed the app. */
export interface AnsweredRoute extends Pick<AppRoute, 'path' | 'callers'> {
  handle(req: IncomingMessage, res: ServerResponse): void | Promise<void>
}

/** What the app tells its modules of beside themselves. */
export interface AppOptions {
  /** Every registered project, for a module's {@link AppContext.projects}; none when unsaid. */
  projects?: () => Promise<ProjectRef[]>
}

/**
 * The app, as its modules take part in it: the one way anything calls what they give ui
 * ({@link UiPlugin}), a plugin's only where it is on. One that throws is told ({@link Plugins.report}), and
 * the others go on.
 */
export interface App {
  /** The modules, which are on, and their settings. */
  readonly plugins: Plugins
  /** Hand over this computer's sessions, opened with these plugins: what the modules are given as {@link AppContext.sessions}. Before anything of the app is asked. */
  opened(sessions: LocalSessions): void
  /** The addresses the modules on answer for callers that are no page of the app's; a second route at a path is left out. */
  routes(): Promise<AnsweredRoute[]>
  /**
   * What needs the person, every module's items in the distribution's order, and whether every module answered.
   * With no project, a plugin kept per project is asked where it is on in every project, or in one (`AppAttention`).
   */
  attention(args: AttentionArgs): Promise<AttentionRead>
  /**
   * The app started: each module on starts its own work, its signal aborting when the app stops.
   * From then on, a plugin kept per person or per computer starts when it is switched on, and
   * stops when it is switched off; one kept per project starts with the app wherever it is on.
   */
  started(app: AppStart): Promise<void>
  /** The app is stopping: the modules started stop, the last first; with `pause`, what works pauses until the app is back. */
  stopping(how?: AppStopping): Promise<void>
  /**
   * Switch a plugin, and as it comes on, the plugins it needs: its Enabled row ({@link Plugins.setEnabled}),
   * its work, and the modules on there told that it came on.
   */
  switchPlugin(name: string, on: boolean, project?: ProjectRef): Promise<void>
  /** The folder `openagent` was typed in, made a project by the first module that answers for it: the modules on in it are told when it was added just now. */
  folderGiven(folder: string): Promise<GivenFolder | undefined>
  /** What the module that keeps the list of projects tells the others through. */
  readonly lifecycle: ProjectsLifecycle
}

type UiModule = ModuleDefinition & Partial<UiPlugin>

/** What a route's path may be: `/_`, then a name of lower-case words joined by dashes. */
const ROUTE_PATH = /^\/_[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** The word a command is typed with after `openagent`: lower-case words joined by dashes. */
const COMMAND_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** The app of a distribution's modules. Throws for a module that gives a route at a path that is none, or a command that is no word. */
export function createApp(plugins: Plugins, opts: AppOptions = {}): App {
  const modules: readonly UiModule[] = plugins.modules
  check(modules)
  const { report, settings } = plugins

  let app: AppStart | undefined
  let sessions: LocalSessions | undefined
  const opened = (): LocalSessions => {
    if (sessions === undefined) throw new Error("this computer's sessions were not handed to the app (App.opened)")
    return sessions
  }
  /** The modules started, in the order they were, each with what aborts its signal. */
  const live = new Map<UiModule, AbortController>()
  const contextOf = (module: UiModule): AppContext => ({
    projects: async () => {
      const all = (await opts.projects?.()) ?? []
      if (module.plugin?.scope !== 'project') return all
      const flags = await Promise.all(all.map(project => plugins.enabled(module.name, project)))
      return all.filter((_, i) => flags[i])
    },
    settings,
    get signal() {
      return live.get(module)?.signal ?? app?.signal ?? new AbortController().signal
    },
    ...(app !== undefined ? { url: app.url } : {}),
    plugins,
    get sessions() {
      return opened()
    },
    runs: async project => opened().list(project),
  })

  /** The modules on where the plugin `name` came on are told. */
  const cameOn = async (name: string, project?: ProjectRef): Promise<void> => {
    for (const module of await plugins.on<UiPlugin>(project)) {
      if (module.name === name) continue
      try {
        await module.ui?.lifecycle?.pluginSwitchedOn?.(name, project, contextOf(module))
      } catch (error) {
        report(module.name, 'ui.lifecycle.pluginSwitchedOn', error)
      }
    }
  }
  const lifecycle: ProjectsLifecycle = {
    async added(project) {
      for (const module of await plugins.on<UiPlugin>(project)) {
        try {
          await module.ui?.lifecycle?.projectAdded?.(project, contextOf(module))
        } catch (error) {
          report(module.name, 'ui.lifecycle.projectAdded', error)
        }
      }
      // A plugin on in every project comes on in this one as it is added: told as its switch is.
      for (const module of await plugins.on(project)) if (module.plugin) await cameOn(module.name, project)
    },
    // Every module, on or not there now, as each is told of the removal: the first that refuses
    // keeps the project. One that cannot tell refuses too, in its words: a run of its may be at work.
    async refusal(project) {
      for (const module of modules) {
        try {
          const reason = await module.ui?.lifecycle?.refuseRemoval?.(project, contextOf(module))
          if (reason !== undefined) return reason
        } catch (error) {
          report(module.name, 'ui.lifecycle.refuseRemoval', error)
          return `${module.name} could not tell whether the project may go: ${error instanceof Error ? error.message : String(error)}`
        }
      }
      return undefined
    },
    async removed(project: ProjectRef, removal: ProjectRemoval) {
      const cleaned: CleanupReport = { removed: [], kept: [], failed: [] }
      // Every module, on or not there now: each cleans up whatever it kept while it was.
      for (const module of modules) {
        try {
          const answer = await module.ui?.lifecycle?.projectRemoved?.(project, contextOf(module), removal)
          if (answer) {
            cleaned.removed.push(...answer.removed)
            cleaned.kept.push(...answer.kept)
          }
        } catch (error) {
          report(module.name, 'ui.lifecycle.projectRemoved', error)
          cleaned.failed.push(`${module.name}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return cleaned
    },
  }
  const startOne = async (module: UiModule, start: AppStart): Promise<void> => {
    const stop = new AbortController()
    start.signal.addEventListener('abort', () => stop.abort(), { once: true })
    live.set(module, stop)
    try {
      await module.ui?.lifecycle?.started?.(contextOf(module))
    } catch (error) {
      report(module.name, 'ui.lifecycle.started', error)
    }
  }
  const stopOne = async (module: UiModule, how: AppStopping = { pause: false }): Promise<void> => {
    const stop = live.get(module)
    if (!stop) return
    live.delete(module)
    stop.abort()
    try {
      await module.ui?.lifecycle?.stopping?.(how, contextOf(module))
    } catch (error) {
      report(module.name, 'ui.lifecycle.stopping', error)
    }
  }
  const switchPlugin = async (name: string, on: boolean, project?: ProjectRef): Promise<void> => {
    const module: UiModule | undefined = plugins.module(name)
    // Switched on, what it works through comes on with it, where it is: one switch is enough.
    if (on) for (const need of module?.plugin?.needs ?? []) if (plugins.module(need)?.plugin && !(await plugins.enabled(need, project))) await switchPlugin(need, true, project)
    await plugins.setEnabled(name, on, project)
    // Once the app started, one kept per person or per computer starts or stops with its switch.
    if (module && module.plugin?.scope !== 'project' && app && !app.signal.aborted) {
      if (on && !live.has(module)) await startOne(module, app)
      if (!on) await stopOne(module)
    }
    if (on) await cameOn(name, project)
  }

  return {
    plugins,
    opened: given => void (sessions = given),
    async routes() {
      const kept = new Map<string, { module: string; route: AnsweredRoute }>()
      for (const module of await plugins.on<UiPlugin>()) {
        for (const route of module.ui?.routes ?? []) {
          const first = kept.get(route.path)
          if (first) report(module.name, 'ui.routes', new Error(`${first.module} gives a route at ${route.path} already`))
          else kept.set(route.path, { module: module.name, route: { ...route, handle: (req, res) => route.handle(req, res, contextOf(module)) } })
        }
      }
      return [...kept.values()].map(({ route }) => route)
    },
    async attention(args) {
      const on = new Set<UiModule>(await plugins.on<UiPlugin>(args.project, args.options))
      // Asked about this computer, with no project: a plugin kept per project is asked where every
      // project has it, and also where it is on in one of the registry's projects.
      const inSome = async (module: UiModule): Promise<boolean> =>
        args.project === undefined && module.plugin?.scope === 'project' && !args.options?.plugins?.without?.includes(module.name) && (await contextOf(module).projects()).length > 0
      // Every module at once: each reads what it says, a git host among them.
      const said = await Promise.all(
        modules.map(async module => {
          const attention = module.ui?.attention
          if (!attention || !(on.has(module) || (await inSome(module)))) return []
          try {
            return (await attention(args, contextOf(module))).map(item => ({ ...item, module: module.name }))
          } catch (error) {
            report(module.name, 'ui.attention', error)
            return undefined
          }
        }),
      )
      return { items: said.flatMap(items => items ?? []), whole: said.every(items => items !== undefined) }
    },
    async started(start) {
      app = start
      for (const module of modules) {
        // A plugin kept per project starts wherever it is: its projects() says where it is on.
        if (module.plugin && module.plugin.scope !== 'project' && !(await plugins.enabled(module.name))) continue
        await startOne(module, start)
      }
    },
    async stopping(how) {
      for (const module of [...live.keys()].reverse()) await stopOne(module, how)
    },
    switchPlugin,
    async folderGiven(folder) {
      for (const module of modules) {
        // Not caught: the folder is asked about by the person who typed the command, and told why it is no project.
        const given = await module.ui?.lifecycle?.folderGiven?.(folder, contextOf(module))
        if (!given) continue
        if (given.added) await lifecycle.added(given.project)
        return given
      }
      return undefined
    },
    lifecycle,
  }
}

function check(modules: readonly UiModule[]): void {
  for (const { name, ui } of modules) {
    for (const route of ui?.routes ?? []) if (!ROUTE_PATH.test(route.path)) throw new Error(`${name}'s route ${JSON.stringify(route.path)} is no route's path: /_ and a name`)
    for (const command of ui?.commands ?? []) if (!COMMAND_NAME.test(command.name)) throw new Error(`${name}'s command ${JSON.stringify(command.name)} is no word of the openagent command: lower-case words joined by dashes`)
  }
}
