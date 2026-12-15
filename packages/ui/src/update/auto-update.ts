import { defineSetting, type Settings } from '@openagt/hooks'
import type { Updater } from './updater.js'

/**
 * OpenAgent looks for its updates by itself (#2452): a minute after it starts and every hour after,
 * so the Settings gear's dot says one is out; and with the owner's switch on, every few minutes, updating itself once one is, its
 * sessions pausing and going on as for an update pressed. The switch is on until the owner turns it off (#2823).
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

/**
 * Look for an update `firstMs` after the start, then every `everyMs` while `settings` say to update
 * automatically (and update), else every {@link LOOKS_EVERY} of them; until `signal` aborts.
 */
export function watchUpdates(updater: Updater, settings: Settings, signal: AbortSignal, everyMs = AUTO_UPDATE_EVERY_MS, firstMs = FIRST_LOOK_MS): void {
  let ticks = 0
  let timer: NodeJS.Timeout | undefined
  const tick = async (): Promise<void> => {
    if (await settings.get(UPDATE_AUTOMATICALLY).catch(() => false)) await updater.update({ auto: true })
    else if (ticks % LOOKS_EVERY === 0) await updater.check()
    ticks++
  }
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
