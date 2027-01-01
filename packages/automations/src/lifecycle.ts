import { hostname } from 'node:os'
import { isPidAlive } from '@openagt/agent-driver'
import type { ProjectRef, Settings } from '@openagt/plugins'
import type { AppContext, AppLifecycle } from '@openagt/ui/plugin'
import type { PluginAutomation } from './plugin-automations.js'

/** How often the projects are looked at again: one an automation was switched on in starts its scheduler, one whose last automation was switched off stops it. */
export const LOOK_AGAIN_MS = 60_000

export interface SchedulersDeps {
  /** Start the scheduler of the project at `repo`: `start`, which leaves one that runs as it is. */
  start: (repo: string, settings: Settings) => Promise<unknown>
  /** Whether the scheduler of the project at `repo` ended on its own, killed or crashed. */
  died: (repo: string, settings: Settings) => Promise<boolean>
  /** Whether some automation is on in the project at `repo`. */
  isOn: (repo: string, settings: Settings) => Promise<boolean>
  /** Stop it: `stop`, or `stop --unless-keep-alive`. */
  stop: (repo: string, settings: Settings, opts: { unlessKeepAlive?: boolean }) => Promise<unknown>
  /** End what a session's own process could not, in the project at `repo`: where a scheduler runs, its every tick does. */
  sweep: (repo: string, app: AppContext) => Promise<unknown>
  log: (line: string) => void
  /** How often the projects are looked at again. */
  everyMs: number
  /** Have the automations of `project` that come and go with their plugin stand as it does; answers those that are on. */
  follow: (project: ProjectRef, now: Date, app: AppContext) => Promise<PluginAutomation[]>
}

/**
 * The scheduler's clock for as long as OpenAgent runs (#2394): its process (`start`, which ticks
 * every minute) runs in each project an automation is on in, and in no other: a process with nothing
 * to start would only take memory. It starts as OpenAgent starts, as a project is added, and within
 * a minute of an automation being switched on there (at once from the page); it stops within a
 * minute of the last one being switched off there. As OpenAgent stops, and as a project is removed,
 * it stops unless a person set it to keep running (`stop --unless-keep-alive`); a project removed
 * with its files loses what the scheduler left in it then (`cleanup`). A start that fails is told,
 * and tried again at the next look, as is one whose process was killed or crashed. A project with no scheduler has its sessions swept at each look
 * all the same: one whose process died would say it works for ever, and take no message.
 */
export function schedulersLifecycle(deps: Partial<SchedulersDeps> = {}): AppLifecycle {
  // Read only once it is needed: OpenAgent loads every module as it starts.
  const scheduler = () => import('./index.js')
  const start = deps.start ?? (async (repo, settings) => (await scheduler()).startScheduler(repo, settings))
  const stop = deps.stop ?? (async (repo, settings, opts) => (await scheduler()).stopScheduler(repo, settings, opts))
  const died = deps.died ?? (async (repo, settings) => (await import('./scheduler.js')).hasDied(repo, settings))
  const isOn = deps.isOn ?? (async (repo, settings) => (await scheduler()).isAutomationOn(repo, settings))
  const log = deps.log ?? (line => console.log(line))
  const sweep = deps.sweep ?? (async (repo, { plugins }) => {
    const sessions = await import('@openagt/sessions')
    await sessions.sweep(repo, { plugins, host: hostname(), isAlive: isPidAlive, bootedAt: sessions.computerBooted(), log })
  })
  const said = (err: unknown): string => (err instanceof Error ? err.message : String(err))
  const follow = async (project: ProjectRef, app: AppContext): Promise<PluginAutomation[]> => {
    try {
      return await (deps.follow ?? (await scheduler()).followPlugins)(project, new Date(), app)
    } catch (err) {
      log(`[scheduler] could not have the automations of ${project.dir} follow their plugins: ${said(err)}`)
      return []
    }
  }
  /** The projects whose scheduler this OpenAgent keeps running, by folder: the only ones it stops. */
  const started = new Set<string>()
  const startIn = async (repo: string, { settings }: AppContext): Promise<void> => {
    if (started.has(repo)) return
    started.add(repo)
    await start(repo, settings).catch((err: unknown) => {
      started.delete(repo)
      log(`[scheduler] could not start the scheduler of ${repo}: ${said(err)}`)
    })
  }
  const stopIn = async (repo: string, { settings }: AppContext, opts: { unlessKeepAlive?: boolean } = {}): Promise<void> => {
    if (!started.delete(repo)) return
    await stop(repo, settings, opts).catch((err: unknown) => log(`[scheduler] could not stop the scheduler of ${repo}: ${said(err)}`))
  }
  /** The folders of the projects an automation is on in. */
  const whereOn = async (app: AppContext): Promise<Set<string>> => {
    const repos = (await app.projects()).map(project => project.dir)
    const on = await Promise.all(repos.map(repo => isOn(repo, app.settings)))
    return new Set(repos.filter((_, i) => on[i]))
  }
  /** The sweep under way, which no look waits for. */
  let sweeping: Promise<void> | undefined
  const sweepEach = async (projects: readonly ProjectRef[], app: AppContext): Promise<void> => {
    for (const { dir } of projects) await sweep(dir, app).catch((err: unknown) => log(`[scheduler] could not sweep the sessions of ${dir}: ${said(err)}`))
  }
  // One look at a time: a slow one is not joined by the next.
  let looking: Promise<void> = Promise.resolve()
  const look = (app: AppContext): Promise<void> =>
    (looking = looking
      .then(async () => {
        if (app.signal.aborted) return
        const projects = await app.projects()
        for (const project of projects) await follow(project, app)
        const on = await whereOn(app)
        for (const repo of on) {
          if (started.has(repo) && (await died(repo, app.settings))) started.delete(repo)
          await startIn(repo, app)
        }
        // Its last automation was switched off: nothing is left to start there, kept alive or not.
        for (const repo of [...started]) if (!on.has(repo)) await stopIn(repo, app)
        sweeping ??= sweepEach(projects.filter(({ dir }) => !on.has(dir)), app).finally(() => (sweeping = undefined))
      })
      .catch((err: unknown) => log(`[scheduler] could not read where an automation is on: ${said(err)}`)))
  return {
    async started(app) {
      await look(app)
      const timer = setInterval(() => void look(app), deps.everyMs ?? LOOK_AGAIN_MS)
      timer.unref()
      app.signal.addEventListener('abort', () => clearInterval(timer), { once: true })
    },
    async stopping(_how, app) {
      await looking
      // One the page started since the last look is this OpenAgent's too.
      for (const repo of await whereOn(app).catch(() => [])) started.add(repo)
      for (const repo of [...started]) await stopIn(repo, app, { unlessKeepAlive: true })
    },
    async projectAdded(project, app) {
      if (await isOn(project.dir, app.settings)) await startIn(project.dir, app)
    },
    // A plugin that has an automation come and go with it (GitHub replies' /reply) was switched on, or is on in a project
    // just added: the automation is on and the project's scheduler started now, not at the next look.
    async pluginSwitchedOn(name, project, app) {
      for (const one of project ? [project] : await app.projects()) {
        const repo = one.dir
        if (!(await follow(one, app)).some(one => one.plugin === name)) continue
        started.add(repo)
        // `start` leaves one that runs as it is: also one a person stopped, which this switch asks to run.
        await start(repo, app.settings).catch((err: unknown) => log(`[scheduler] could not start the scheduler of ${repo}: ${said(err)}`))
      }
    },
    async projectRemoved(project, app, { files }) {
      // One the page started since the last look is this OpenAgent's too.
      if (await isOn(project.dir, app.settings)) started.add(project.dir)
      await stopIn(project.dir, app, { unlessKeepAlive: true })
      if (!files) return undefined
      // With its files: what the scheduler left in the project goes too, once it is stopped.
      const outcome = await (await scheduler()).cleanup(project.dir, app.settings)
      if (!outcome.ok) throw new Error(`the scheduler is running here (pid ${outcome.pid}): stop it first with npx @openagt/automations stop`)
      return { removed: outcome.removed, kept: outcome.kept }
    },
  }
}
