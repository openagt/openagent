import { useSyncExternalStore } from 'react'
import { BUILD_META } from '../../src/build-header.js'

/**
 * An open page and the OpenAgent it talks to, across an update (#2452), as Vike's deployment
 * synchronization (https://vike.dev/deploy-sync, #2637): the page names its own build
 * (`BUILD_META`, `src/build-header.ts`), and every answer of OpenAgent's says the one it serves
 * (`BUILD_HEADER`). One that says another marks the page out of sync, and nothing more: the page
 * goes on as it is, with the modules it has (`use-modules.ts`), and its next move to another page is
 * a full page load into the new build (`use-route.ts`). One that cannot go on reloads at once
 * ({@link reloadOutdated}).
 * Settings › Updates, the page about the update, loads the new build at once (#2810).
 */

let mine: string | undefined
let served: string | undefined
const listeners = new Set<() => void>()
const browserReload = (): void => location.reload()
let reload = browserReload

/** The build this page is of, as it names it; none where Vite's dev server served it. */
export function pageBuild(): string | undefined {
  return document.querySelector<HTMLMetaElement>(`meta[name="${BUILD_META}"]`)?.content
}

/** What OpenAgent said its build is, on an answer: the page's own, where the page names none. */
export function heardBuild(build: string | null): void {
  if (!build) return
  mine ??= pageBuild() ?? build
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

/** Where the page keeps the build {@link reloadOutdated} last reloaded it from. */
const RELOADED_FROM = 'openagent:reloaded-from'

/**
 * Reloads a page that cannot go on as it is, when it is out of sync: a file it loads late (a chunk, a
 * grammar, a module's part) did not load, being the old build's, gone; or OpenAgent was updated
 * before the page had its modules. Once per build: a page that reloaded and comes here again stays,
 * so a file missing for another reason loops no reload. Whether it reloads.
 */
export function reloadOutdated(): boolean {
  if (!isOutdated() || sessionStorage.getItem(RELOADED_FROM) === mine) return false
  sessionStorage.setItem(RELOADED_FROM, mine!)
  console.info(`[openagent] this page's build ${mine} cannot go on: reloading into ${served}`)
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
