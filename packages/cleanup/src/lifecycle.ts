import type { AppLifecycle } from '@openagt/ui/plugin'
import type { CleanDeps, CleanHost } from './clean.js'
import type { CleanUp } from './history.js'

/** How long after OpenAgent started the first look is: its start, and the sessions that go on with it, come first. */
const FIRST_MS = 10 * 60_000
/** How often it is asked whether a clean-up is due. */
const LOOK_EVERY_MS = 60 * 60_000
/** How long after the last clean-up the next is due: a little under a day, so an hourly look does not put it off by an hour each day. */
const DUE_MS = 23.5 * 60 * 60_000

let cleaning: Promise<void> | undefined

/** The last clean-up, where it failed as a whole: what stopped it, a full disk say, may keep it out of the history too. */
let failed: CleanUp | undefined

export const failedCleanUp = (): CleanUp | undefined => failed

/** Aborted once Cleanup is switched off, or OpenAgent stops: a clean-up a person asked for ends then too. */
let over: AbortSignal | undefined

/** Whether a clean-up is under way. */
export const isCleaning = (): boolean => cleaning !== undefined

/** Clean up now, one at a time: asked while one is under way, that one. */
export function cleanNow(host: CleanHost, deps: CleanDeps = {}): Promise<void> {
  const at = new Date().toISOString()
  return (cleaning ??= import('./clean.js')
    .then(({ clean }) => clean(host, { ...(over ? { signal: over } : {}), ...deps }))
    .then(() => void (failed = undefined))
    .catch((err: unknown) => {
      failed = { at, error: `The cleanup stopped: ${err instanceof Error ? err.message : String(err)}` }
      console.log(`[cleanup] ${failed.error}`)
    })
    .finally(() => (cleaning = undefined)))
}

/** Clean up when the last clean-up was a day ago; else only pnpm's store, where that still waits for a moment no session works. */
async function look(host: CleanHost, deps: CleanDeps): Promise<void> {
  const { readHistory } = await import('./history.js')
  const { last } = await readHistory(deps.store)
  if (last === undefined || Date.now() - Date.parse(last.at) >= DUE_MS) return cleanNow(host, deps)
  if (!isCleaning()) await (await import('./clean.js')).cleanPnpm(host, deps)
}

/** A clean-up a day, for as long as OpenAgent runs and Cleanup is on. */
export function cleanupLifecycle(every: { firstMs: number; lookMs: number } = { firstMs: FIRST_MS, lookMs: LOOK_EVERY_MS }): Pick<AppLifecycle, 'started'> {
  return {
    started(app) {
      over = app.signal
      const once = (): void => void look(app, { signal: app.signal }).catch((err: unknown) => console.log(`[cleanup] could not look whether a clean-up is due: ${err instanceof Error ? err.message : String(err)}`))
      const first = setTimeout(once, every.firstMs)
      const timer = setInterval(once, every.lookMs)
      first.unref()
      timer.unref()
      app.signal.addEventListener('abort', () => (clearTimeout(first), clearInterval(timer)), { once: true })
    },
  }
}
