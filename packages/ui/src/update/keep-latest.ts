import { defineSetting, type Settings } from '@openagt/hooks'
import type { CheckoutUpdater } from './updater.js'

/**
 * Keep this machine on the latest main (#2452): with the owner's switch on, an OpenAgent run from a
 * git checkout looks at origin's main every few minutes and updates itself when it moved, its
 * sessions pausing and going on as for an update pressed. Off by default.
 */

/** The owner's switch, of this computer. */
export const KEEP_LATEST = defineSetting<boolean>({
  key: 'openagent.keep-latest-main',
  scope: 'computer',
  default: false,
  parse: value => (typeof value === 'boolean' ? value : undefined),
})

/** How often origin's main is looked at while the switch is on. */
export const KEEP_LATEST_EVERY_MS = 5 * 60_000

/** Look at origin's main every `everyMs` while `settings` say so, until `signal` aborts. */
export function keepLatest(updater: CheckoutUpdater, settings: Settings, signal: AbortSignal, everyMs = KEEP_LATEST_EVERY_MS): void {
  const tick = async (): Promise<void> => {
    if (await settings.get(KEEP_LATEST).catch(() => false)) await updater.update({ auto: true })
  }
  const timer = setInterval(() => void tick(), everyMs)
  timer.unref()
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
}
