import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ProjectRef, Settings } from '@openagt/plugins'
import type { AppContext, AppLifecycle } from '@openagt/ui/plugin'
import { skillsOf } from '@openagt/skills/plugin'
import { cleanup } from './cleanup.js'

/** How often the projects the plugin is on in are looked at again: one it was switched on in starts its scheduler, one it was switched off in stops it. */
export const LOOK_AGAIN_MS = 60_000

export interface SchedulersDeps {
  /** Start the scheduler of the project at `repo`: `start`, which leaves one that runs as it is. */
  start: (repo: string, settings: Settings) => Promise<unknown>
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
 * every minute) runs in each project the plugin is on in. It starts as OpenAgent starts, as a
 * project is added, and within a minute of the plugin being switched on there; it stops within a
 * minute of the plugin being switched off there. As OpenAgent stops, and as a project is removed,
 * it stops unless a person set it to keep running (`stop --unless-keep-alive`); a project removed
 * with its files loses what this tool left in it then (`cleanup.ts`). A start that fails is told,
 * and tried again at the next look.
 */
export function schedulersLifecycle(deps: Partial<SchedulersDeps> = {}): AppLifecycle {
  // Read only once a scheduler is started: OpenAgent loads every plugin's module, on or not.
  const start = deps.start ?? (async (repo, settings) => (await import('./scheduler.js')).startScheduler(repo, settings))
  const stop = deps.stop ?? (async (repo, settings, opts) => (await import('./scheduler.js')).stopScheduler(repo, settings, opts))
  const log = deps.log ?? (line => console.log(line))
  const switchOnRows = deps.switchOnRows ?? switchOnPluginRows
  const said = (err: unknown): string => (err instanceof Error ? err.message : String(err))
  /** The projects whose scheduler this OpenAgent started, by folder: the only ones it stops. */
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
  // One look at a time: a slow one is not joined by the next.
  let looking: Promise<void> = Promise.resolve()
  const look = (app: AppContext): Promise<void> =>
    (looking = looking
      .then(async () => {
        if (app.signal.aborted) return
        const on = new Set((await app.projects()).map(project => project.dir))
        for (const repo of on) await startIn(repo, app)
        // Switched off there: the person wants no scheduled agents in it, kept alive or not.
        for (const repo of [...started]) if (!on.has(repo)) await stopIn(repo, app)
      })
      .catch((err: unknown) => log(`[scheduler] could not read where the plugin is on: ${said(err)}`)))
  return {
    async started(app) {
      await look(app)
      const timer = setInterval(() => void look(app), deps.everyMs ?? LOOK_AGAIN_MS)
      timer.unref()
      app.signal.addEventListener('abort', () => clearInterval(timer), { once: true })
    },
    async stopping(_how, app) {
      await looking
      for (const repo of [...started]) await stopIn(repo, app, { unlessKeepAlive: true })
    },
    async projectAdded(project, app) {
      await startIn(project.dir, app)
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
      // With its files: what this tool left in the project goes too, once its scheduler is stopped (`cleanup.ts`).
      const outcome = await cleanup(project.dir, app.settings)
      if (!outcome.ok) throw new Error(`the scheduler is running here (pid ${outcome.pid}): stop it first with npx @openagt/scheduled-agents@0.1 stop`)
      return { removed: outcome.removed, kept: outcome.kept }
    },
  }
}

/** Switch on the scheduled rows of the plugin `plugin`'s skills in `project`, but those that start off, each as a person's switch does; answers their names. */
async function switchOnPluginRows(project: ProjectRef, plugin: string, now: Date, app: AppContext): Promise<string[]> {
  const [{ skillSchedule }, { updateState, withSwitchedOn }, { RUN_SKILLS_DIR }] = await Promise.all([import('./schedule.js'), import('./state.js'), import('./names.js')])
  const names: string[] = []
  for (const skill of (await skillsOf(app.plugins, { project, options: {} })).filter(one => one.module === plugin)) {
    const md = await readFile(join(typeof skill.dir === 'string' ? skill.dir : fileURLToPath(skill.dir), 'SKILL.md'), 'utf8').catch(() => undefined)
    if (md !== undefined) names.push(...skillSchedule(skill.name, md, RUN_SKILLS_DIR).commands.filter(command => !command.startsOff).map(command => command.name))
  }
  if (names.length > 0) await updateState(project.dir, app.settings, state => names.reduce((next, name) => withSwitchedOn(next, name, now, { plugin }), state))
  return names
}
