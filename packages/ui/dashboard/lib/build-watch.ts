import { useSyncExternalStore } from 'react'

/**
 * An open page and the OpenAgent it talks to, across an update (#2452), as Vike's deployment
 * synchronization (https://vike.dev/deploy-sync, #2637): every answer of OpenAgent's says the build
 * it serves (`BUILD_HEADER`, `src/dashboard/build-id.ts`); the first the page hears, as it loads, is
 * its own. One that says another marks the page out of sync, and nothing more: the page goes on as
 * it is, and its next move to another page is a full page load into the new build (`use-route.ts`).
 * A file of the old build the page loads late and finds gone reloads it too (`missingFile`).
 * Settings › Updates, the page about the update, loads the new build at once (#2810).
 */

/** The header that carries the build OpenAgent serves. */
export const BUILD_HEADER = 'x-openagent-build'

let mine: string | undefined
let served: string | undefined
const listeners = new Set<() => void>()
const browserReload = (): void => location.reload()
let reload = browserReload

/** What OpenAgent said its build is, on an answer. */
export function heardBuild(build: string | null): void {
  if (!build) return
  mine ??= build
  if (build === (served ?? mine)) return
  served = build
  console.info(
    build === mine
      ? `[openagent] OpenAgent serves this page's build ${mine} again`
      : `[openagent] OpenAgent serves build ${build}, this page ${mine}: the next page opened loads it`,
  )
  for (const listener of listeners) listener()
}

/** Whether OpenAgent serves another build than the page runs. */
export function isOutdated(): boolean {
  return served !== undefined && served !== mine
}

/** The same, for a component: it draws again when it changes. */
export function useOutdatedPage(): boolean {
  return useSyncExternalStore(listener => (listeners.add(listener), () => void listeners.delete(listener)), isOutdated)
}

/** Load the page anew: the build OpenAgent serves. */
export function reloadPage(): void {
  reload()
}

/** Where the page keeps the build it last reloaded from for a missing file. */
const RELOADED_FROM = 'openagent:reloaded-for-missing-file'

/**
 * A file the page loads late (a chunk, a grammar, a module's part) did not load: when the page is out
 * of sync, it is the old build's, gone, and the page reloads into the new one. Once per build: a
 * page that reloaded and misses a file again stays, so a file missing for another reason loops no
 * reload. Whether it reloads.
 */
export function missingFile(): boolean {
  if (!isOutdated() || sessionStorage.getItem(RELOADED_FROM) === mine) return false
  sessionStorage.setItem(RELOADED_FROM, mine!)
  console.info(`[openagent] a file of this page's build ${mine} is gone: reloading into ${served}`)
  reloadPage()
  return true
}

/** For tests: what a reload does instead. */
export function reloadWith(instead: () => void): void {
  reload = instead
}

/** For tests: forget the builds heard, and reload as the browser does. */
export function resetBuildWatch(): void {
  mine = undefined
  served = undefined
  reload = browserReload
  sessionStorage.removeItem(RELOADED_FROM)
}
