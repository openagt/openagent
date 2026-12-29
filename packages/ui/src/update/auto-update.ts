import { defineSetting, type Settings } from '@openagt/plugins'
import type { Updater } from './updater.js'

/**
 * OpenAgent looks for its updates by itself (#2452): a minute after it starts and every hour after,
 * so the Settings gear's dot says one is out; and with the owner's switch on, every few minutes, updating itself once one is.
 * It waits for no session: the ones at work go on through an update (#3244). The switch is on until
 * the owner turns it off (#2823).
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

export interface WatchOptions {
  everyMs?: number
  firstMs?: number
}

/**
 * Look for an update `firstMs` after the start, then every `everyMs` while `settings` say to update
 * automatically (and update), else every {@link LOOKS_EVERY} of them; until `signal` aborts.
 */
export function watchUpdates(updater: Updater, settings: Settings, signal: AbortSignal, opts: WatchOptions = {}): void {
  const { everyMs = AUTO_UPDATE_EVERY_MS, firstMs = FIRST_LOOK_MS } = opts
  let ticks = 0
  let timer: NodeJS.Timeout | undefined
  /** Tell the updater when the next look is. */
  const plan = (ms: number): void => updater.plan({ at: new Date(Date.now() + ms).toISOString() })
  const tick = async (): Promise<void> => {
    plan(everyMs)
    const auto = await settings.get(UPDATE_AUTOMATICALLY).catch(() => false)
    if (auto) await updater.update({ auto: true })
    else if (ticks % LOOKS_EVERY === 0) await updater.check()
    ticks++
  }
  plan(firstMs)
  const first = setTimeout(() => {
    void tick()
    timer = setInterval(() => void tick(), everyMs).unref()
  }, firstMs).unref()
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(first)
      clearInterval(timer)
    },
    { once: true },
  )
}
