import { defineSetting, type Settings } from '@openagt/hooks'
import type { Updater } from './updater.js'

/**
 * OpenAgent looks for its updates by itself (#2452): a minute after it starts and every hour after,
 * so the Settings gear's dot says one is out; and with the owner's switch on, every few minutes, updating itself once one is, its
 * sessions pausing and going on as for an update pressed. The switch is on until the owner turns it off (#2823).
 *
 * An automatic update waits while a session works (#3095): starting again ends the commands a
 * session runs (a test run, a build), so with an update every few minutes none of them ever
 * finished. It updates as soon as no session works, and after {@link HOLD_MAX_MS} whatever works.
 * An update a person presses waits for nothing.
 *
 * When it next goes is told to the updater (`plan`), for Settings › Updates to say (#3216).
 */

/** The owner's switch, of this computer: "Update automatically". */
export const UPDATE_AUTOMATICALLY = defineSetting<boolean>({
  key: 'openagent.update-automatically',
  scope: 'computer',
  default: true,
  parse: value => (typeof value === 'boolean' ? value : undefined),
})

/** How often the newest is looked at while the switch is on. */
export const AUTO_UPDATE_EVERY_MS = 5 * 60_000

/** How many of those go by between two looks while it is off. */
export const LOOKS_EVERY = 12

/** How long after OpenAgent starts it first looks: not while it starts, nor in a test's dashboard that stops within it. */
export const FIRST_LOOK_MS = 60_000

/** How long an automatic update waits for the sessions at work, at most. */
export const HOLD_MAX_MS = 30 * 60_000

/** How often an update that waits asks whether a session still works. */
export const HOLD_LOOK_MS = 30_000

export interface WatchOptions {
  /** Whether a session works on this computer: one a restart would pause. */
  atWork: () => Promise<boolean>
  everyMs?: number
  firstMs?: number
  holdMaxMs?: number
  holdLookMs?: number
  log?: (line: string) => void
}

/**
 * Look for an update `firstMs` after the start, then every `everyMs` while `settings` say to update
 * automatically (and update, once no session is at work or the update waited `holdMaxMs`), else
 * every {@link LOOKS_EVERY} of them; until `signal` aborts.
 */
export function watchUpdates(updater: Updater, settings: Settings, signal: AbortSignal, opts: WatchOptions): void {
  const { atWork, everyMs = AUTO_UPDATE_EVERY_MS, firstMs = FIRST_LOOK_MS, holdMaxMs = HOLD_MAX_MS, holdLookMs = HOLD_LOOK_MS, log = () => {} } = opts
  let ticks = 0
  let timers: NodeJS.Timeout[] = []
  /** Since when an update that is out waits for the sessions at work. */
  let held: number | undefined
  /** When the next tick is. */
  let nextTick = Date.now() + firstMs
  /** Tell the updater when the next automatic update is: at each tick, and as one starts or ends to wait. */
  const plan = (): void => updater.plan(held === undefined ? { at: new Date(nextTick).toISOString() } : { at: new Date(held + holdMaxMs).toISOString(), waits: true })
  plan()
  /** One look at a time: a look that waits and a tick never update twice. */
  let looking = false
  const update = async (): Promise<void> => {
    // A session whose work cannot be read counts as at work: the update waits, at most `holdMaxMs`.
    if (await atWork().catch(() => true)) {
      if (held === undefined) {
        if ((await updater.check()).step !== 'available') return
        held = Date.now()
        plan()
        log('[openagent] update: one is out, and waits while a session works')
      }
      if (Date.now() - held < holdMaxMs) return
      log('[openagent] update: it waited long enough for the sessions at work')
    }
    held = undefined
    plan()
    await updater.update({ auto: true })
  }
  const look = async (work: () => Promise<void>): Promise<void> => {
    if (looking) return
    looking = true
    try {
      await work()
    } finally {
      looking = false
    }
  }
  const tick = (): Promise<void> =>
    look(async () => {
      const auto = await settings.get(UPDATE_AUTOMATICALLY).catch(() => false)
      if (auto) await update()
      else {
        held = undefined
        plan()
        if (ticks % LOOKS_EVERY === 0) await updater.check()
      }
      ticks++
    })
  const onTick = (): void => {
    nextTick = Date.now() + everyMs
    plan()
    void tick()
  }
  const first = setTimeout(() => {
    onTick()
    timers = [
      setInterval(onTick, everyMs).unref(),
      // An update that waits goes as soon as no session works, not at the next tick: sessions rarely all rest at once.
      setInterval(() => void (held !== undefined && look(update)), holdLookMs).unref(),
    ]
  }, firstMs).unref()
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(first)
      for (const timer of timers) clearInterval(timer)
    },
    { once: true },
  )
}
