import type { CleanupReport, GivenFolder, ProjectRemoval, ProjectsLifecycle, Plugins, ModuleDefinition, ProjectRef } from '@openagt/plugins'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { somethingChanged } from './dashboard/kept-reads.js'
import type { AppChange, AppContext, AppRoute, AppStopping, TeammateAccount, AttentionArgs, AttentionItem, AttentionSession, AppWatch, UiPlugin } from './plugin.js'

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

/** What the modules on say of the sessions items are about, by id, and whether each one answered. */
export interface SessionsRead {
  sessions: ReadonlyMap<string, AttentionSession>
  whole: boolean
}

/** A route of a module's (`AppRoute`), as the dashboard's server has it answer: its module is handed the app. */
export interface AnsweredRoute extends Pick<AppRoute, 'path' | 'pageOnly'> {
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
  /** The addresses the modules on answer; a second route at a path is left out. */
  routes(): Promise<AnsweredRoute[]>
  /**
   * What needs the person, every module's items in the distribution's order, and whether every module answered.
   * With no project, a plugin kept per project is asked where it is on in every project, or in one (`AppAttention`).
   */
  attention(args: AttentionArgs): Promise<AttentionRead>
  /** What the modules on say of the project's sessions, or with none of the ones with no project (`AppSessions`). */
  sessions(project: ProjectRef | undefined): Promise<SessionsRead>
  /** The projects something works in now, by id, each once: what every module on says (`AppWorking`). */
  working(): Promise<string[]>
  /** When the project was last active, ISO: the latest the modules on say (`AppLastActive`). */
  lastActive(project: ProjectRef): Promise<string | undefined>
  /** The accounts the teammate `login` added on this computer, as every module says (`AppTeammates`), on or not. Rejects when one cannot say. */
  teammateAccounts(login: string): Promise<TeammateAccount[]>
  /** The teammate `login` is off the team: every module deletes the accounts they added. Answers why, in words, for each that could not. */
  teammateRemoved(login: string): Promise<string[]>
  /** Tell `listener` each change the modules say (`AppContext.changed`), until the answer is called: a page is open, so the modules watch (`AppWatching`). */
  follow(listener: (change: AppChange) => void): () => void
  /** A call that may have changed something was done in the project, by its id: the modules that watch look there now. */
  acted(projectId: string): void
  /**
   * The app started: each module on starts its own work, its signal aborting when the app stops.
   * From then on, a plugin kept per person or per computer starts when it is switched on, and
   * stops when it is switched off; one kept per project starts with the app wherever it is on.
   */
  started(app: AppStart): Promise<void>
  /** The app is stopping: the modules started stop, the last first; with `pause`, what works pauses until the app is back. */
  stopping(how?: AppStopping): Promise<void>
  /**
   * Switch a plugin: its Enabled row ({@link Plugins.setEnabled}), its work, and the modules on there told that it came on.
   */
  switchPlugin(name: string, on: boolean, project?: ProjectRef): Promise<void>
  /**
   * The folder `openagent` was typed in, made a project by the first module on that takes it (`AppFolderGiven`);
   * none when no module does. One that fails rejects: the command says why.
   */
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
  /** Who is told each change. */
  const listeners = new Set<(change: AppChange) => void>()
  /** What the modules watch, while someone is told. */
  let watches: Promise<AppWatch[]> | undefined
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
    changed(change) {
      somethingChanged()
      for (const listener of [...listeners]) listener(change)
    },
  })
  const watch = async (): Promise<AppWatch[]> =>
    (await plugins.on<UiPlugin>()).flatMap(module => {
      try {
        const own = module.ui?.watching?.(contextOf(module))
        return own ? [own] : []
      } catch (error) {
        report(module.name, 'ui.watching', error)
        return []
      }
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
    async refusal(project) {
      for (const module of modules) {
        try {
          const refused = await module.ui?.lifecycle?.removalRefused?.(project, contextOf(module))
          if (refused !== undefined) return refused
        } catch (error) {
          report(module.name, 'ui.lifecycle.removalRefused', error)
          return `${module.name} could not check whether the project may be removed: ${error instanceof Error ? error.message : String(error)}`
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
    async sessions(project) {
      const said = await Promise.all(
        (await plugins.on<UiPlugin>(project)).map(async module => {
          try {
            return [...((await module.ui?.sessions?.(project, contextOf(module))) ?? [])]
          } catch (error) {
            report(module.name, 'ui.sessions', error)
            return undefined
          }
        }),
      )
      return { sessions: new Map(said.flatMap(sessions => sessions ?? [])), whole: said.every(sessions => sessions !== undefined) }
    },
    async working() {
      const said = await Promise.all(
        (await plugins.on<UiPlugin>()).map(async module => {
          try {
            return (await module.ui?.working?.(contextOf(module))) ?? []
          } catch (error) {
            report(module.name, 'ui.working', error)
            return []
          }
        }),
      )
      return [...new Set(said.flat())]
    },
    async lastActive(project) {
      const said = await Promise.all(
        (await plugins.on<UiPlugin>(project)).map(async module => {
          try {
            return await module.ui?.lastActive?.(project, contextOf(module))
          } catch (error) {
            report(module.name, 'ui.lastActive', error)
            return undefined
          }
        }),
      )
      // ISO timestamps sort chronologically.
      return said.filter(at => at !== undefined).sort().at(-1)
    },
    async teammateAccounts(login) {
      return (await Promise.all(modules.map(async module => (await module.ui?.teammates?.accounts(login, contextOf(module))) ?? []))).flat()
    },
    async teammateRemoved(login) {
      const failed: string[] = []
      for (const module of modules) {
        try {
          await module.ui?.teammates?.removed(login, contextOf(module))
        } catch (error) {
          report(module.name, 'ui.teammates.removed', error)
          failed.push(error instanceof Error ? error.message : String(error))
        }
      }
      return failed
    },
    follow(listener) {
      // Its own entry, so one listener given twice is told twice and stopped once each.
      const own = (change: AppChange): void => listener(change)
      listeners.add(own)
      watches ??= watch()
      return () => {
        if (!listeners.delete(own) || listeners.size > 0) return
        void watches?.then(all => all.forEach(one => one.stop()))
        watches = undefined
      }
    },
    acted(projectId) {
      void watches?.then(all => all.forEach(one => one.look(projectId)))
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
      for (const module of await plugins.on<UiPlugin>()) {
        const given = await module.ui?.folderGiven?.(folder, lifecycle, contextOf(module))
        if (given !== undefined) return given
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
