import type { ProjectRef, Settings } from '@openagt/plugins'
import type { AppContext, AppLifecycle } from '@openagt/ui/plugin'

/** How often the projects are looked at again: one an automation was switched on in starts its scheduler, one whose last automation was switched off stops it. */
export const LOOK_AGAIN_MS = 60_000

export interface SchedulersDeps {
  /** Start the scheduler of the project at `repo`: `start`, which leaves one that runs as it is. */
  start: (repo: string, settings: Settings) => Promise<unknown>
  /** Whether some automation is on in the project at `repo`. */
  isOn: (repo: string, settings: Settings) => Promise<boolean>
  /** Stop it: `stop`, or `stop --unless-keep-alive`. */
  stop: (repo: string, settings: Settings, opts: { unlessKeepAlive?: boolean }) => Promise<unknown>
  log: (line: string) => void
  /** How often the projects are looked at again. */
  everyMs: number
  /** Switch on, at `now`, the scheduled rows of the plugin `plugin`'s skills in `project`, but those that start off; answers their names. */
  switchOnRows: (project: ProjectRef, plugin: string, now: Date, app: AppContext) => Promise<string[]>
}

/**
 * The scheduler's clock for as long as OpenAgent runs (#2394): its process (`start`, which ticks
 * every minute) runs in each project an automation is on in, and in no other: a process with nothing
 * to start would only take memory. It starts as OpenAgent starts, as a project is added, and within
 * a minute of an automation being switched on there (at once from the page); it stops within a
 * minute of the last one being switched off there. As OpenAgent stops, and as a project is removed,
 * it stops unless a person set it to keep running (`stop --unless-keep-alive`); a project removed
 * with its files loses what the scheduler left in it then (`cleanup`). A start that fails is told,
 * and tried again at the next look.
 */
export function schedulersLifecycle(deps: Partial<SchedulersDeps> = {}): AppLifecycle {
  // Read only once it is needed: OpenAgent loads every module as it starts.
  const scheduler = () => import('@openagt/scheduled-agents')
  const start = deps.start ?? (async (repo, settings) => (await scheduler()).startScheduler(repo, settings))
  const stop = deps.stop ?? (async (repo, settings, opts) => (await scheduler()).stopScheduler(repo, settings, opts))
  const isOn = deps.isOn ?? (async (repo, settings) => (await scheduler()).isAutomationOn(repo, settings))
  const log = deps.log ?? (line => console.log(line))
  const switchOnRows = deps.switchOnRows ?? (async (project, plugin, now, app) => (await scheduler()).switchOnPluginRows(project, plugin, now, app))
  const said = (err: unknown): string => (err instanceof Error ? err.message : String(err))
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
  // One look at a time: a slow one is not joined by the next.
  let looking: Promise<void> = Promise.resolve()
  const look = (app: AppContext): Promise<void> =>
    (looking = looking
      .then(async () => {
        if (app.signal.aborted) return
        const on = await whereOn(app)
        for (const repo of on) await startIn(repo, app)
        // Its last automation was switched off: nothing is left to start there, kept alive or not.
        for (const repo of [...started]) if (!on.has(repo)) await stopIn(repo, app)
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
    // A plugin whose skills have scheduled rows (GitHub replies' /reply) was switched on, or is on in a project just
    // added: its rows come on, but those that start off (`starts-off`), and the project's scheduler is started now, not at the next look, so its checks run.
    // One switch is enough, for the projects added later too.
    async pluginSwitchedOn(name, project, app) {
      for (const one of project ? [project] : await app.projects()) {
        const repo = one.dir
        const rows = await switchOnRows(one, name, new Date(), app).catch((err: unknown) => {
          log(`[scheduler] could not switch on the rows of ${name} in ${repo}: ${said(err)}`)
          return []
        })
        if (rows.length === 0) continue
        started.add(repo)
        // `start` leaves one that runs as it is: also one a person stopped, which this switch asks to run.
        await start(repo, app.settings).catch((err: unknown) => log(`[scheduler] could not start the scheduler of ${repo}: ${said(err)}`))
      }
    },
    async projectRemoved(project, app, { files }) {
      await stopIn(project.dir, app, { unlessKeepAlive: true })
      if (!files) return undefined
      // With its files: what the scheduler left in the project goes too, once it is stopped.
      const outcome = await (await scheduler()).cleanup(project.dir, app.settings)
      if (!outcome.ok) throw new Error(`the scheduler is running here (pid ${outcome.pid}): stop it first with npx @openagt/scheduled-agents@0.1 stop`)
      return { removed: outcome.removed, kept: outcome.kept }
    },
  }
}
