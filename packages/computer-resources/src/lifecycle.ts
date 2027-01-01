import { setTimeout as wait } from 'node:timers/promises'
import { sessionsHome } from '@openagt/local-data'
import { sessionsAlive } from '@openagt/sessions'
import type { AppContext, AppLifecycle } from '@openagt/ui/plugin'
import { countEarlier } from './earlier.js'
import { readEarlier, saveEarlier } from './history.js'
import { thisComputer } from './computer.js'
import { COUNT_EVERY_MS, Monitor } from './monitor.js'
import { processLooks } from './processes.js'

/** How long after OpenAgent started the logs of earlier days are read: its start, and the sessions that go on with it, come first. */
const EARLIER_AFTER_MS = 60_000

let current: Monitor | undefined

/** What measures this computer now; none while the plugin is off. */
export const monitor = (): Monitor | undefined => current

/** How many agents are at work on this computer: in each project, and in none. */
async function sessionsAtWork(app: Pick<AppContext, 'projects'>): Promise<number> {
  const sessions = await Promise.all([...(await app.projects()).map(project => project.dir), sessionsHome()].map(dir => sessionsAlive(dir)))
  // Two projects may be one folder's.
  return new Set(sessions.flat()).size
}

const say = (what: string) => (err: unknown): void => console.log(`[computer-resources] ${what}: ${err instanceof Error ? err.message : String(err)}`)

/** Measure until `signal` is aborted: one count after another, so a slow one is never overtaken. A failure that stays is said once. */
async function measure(monitor: Monitor, signal: AbortSignal): Promise<void> {
  let failed = false
  while (!signal.aborted) {
    await monitor.count().then(
      () => (failed = false),
      (err: unknown) => {
        if (!failed) say('could not measure')(err)
        failed = true
      },
    )
    await wait(COUNT_EVERY_MS, undefined, { signal, ref: false }).catch(() => {})
  }
}

/** Count, once, how many agents were at work on the days before this was measured. */
async function earlier(app: AppContext, after: number): Promise<void> {
  if ((await readEarlier()) !== undefined) return
  await wait(after, undefined, { signal: app.signal, ref: false })
  const days = await countEarlier({ plugins: app.plugins, projects: await app.projects(), signal: app.signal })
  if (days !== undefined) await saveEarlier(days)
}

/** Measure for as long as OpenAgent runs and the plugin is on. */
export function measuring({ earlierAfterMs = EARLIER_AFTER_MS }: { earlierAfterMs?: number } = {}): Pick<AppLifecycle, 'started' | 'stopping'> {
  return {
    started(app) {
      current = new Monitor({ computer: thisComputer(), uses: processLooks(), atWork: () => sessionsAtWork(app) })
      void measure(current, app.signal)
      void earlier(app, earlierAfterMs).catch((err: unknown) => {
        if (!app.signal.aborted) say('could not count the agents of earlier days')(err)
      })
    },
    async stopping() {
      const stopped = current
      current = undefined
      await stopped?.stop().catch(say('could not save what was measured'))
    },
  }
}
