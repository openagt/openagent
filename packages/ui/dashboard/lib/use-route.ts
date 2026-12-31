import { useSyncExternalStore } from 'react'
import { parseRoute, formatRoute, keepPageQuery, type Route } from './route.js'
import type { ProjectAddresses } from '../../src/project-address.js'
import { isOutdated, reloadPage } from './build-watch.js'
import { landedOn } from './focus-home.js'
import { placeWhileDrawn } from './place-while-drawn.js'

// The route as state (#784): read the current one, go to another. Back/Forward are free, and a
// session is a link you can paste, reload, and open twice.
//
// This was Vike's client router (F1). Its entire contribution here was a `usePageContext()` that
// exposed `urlPathname` and a `navigate()` — plus a catch-all `+route.ts` whose return value was
// deliberately never read, existing only so a navigation to any path resolved to the one page, and
// an `+onBeforePrerenderStart.ts` naming `/` so a shell got emitted at all. What is left is the
// History API, which is what those were wrapping.
//
// A page OpenAgent was updated under (`build-watch.ts`) moves as Vike's deployment synchronization
// does (#2637): its next move to another page, Back and Forward too, is a full page load, so it
// lands on the new build without being cut off where it is.

/** Subscribers to the URL, woken by Back/Forward and by our own pushes. */
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** Where an entry the dashboard writes keeps the address it was entered from: what a return goes back to. */
const BEHIND = 'openagent:behind'
/** Where an entry opened beside another keeps how many entries back that address is; one where it says none. */
const BEHIND_BY = 'openagent:behind-by'

/** How many entries back the address the entry whose state is `state` was entered from is. */
function behindBy(state: Record<string, unknown> | null): number {
  const by = state?.[BEHIND_BY]
  return typeof by === 'number' ? by : 1
}

/** A new entry after the one shown, at `url`, entered from the entry shown; one `beside` it, a page of the same thing, from where the entry shown was, one entry further. */
function push(url: string, beside: boolean): void {
  const state = window.history.state as Record<string, unknown> | null
  const behind = state?.[BEHIND]
  const from = beside && typeof behind === 'string' ? { [BEHIND]: behind, [BEHIND_BY]: behindBy(state) + 1 } : { [BEHIND]: currentUrl() }
  window.history.pushState(from, '', url)
}

/** Go back to the place the entry shown was entered from: by Back, as many entries as it is behind, when `isBehind` says the address it was entered from is that place, else by `otherwise`, a move. */
export function back(isBehind: (address: string) => boolean, otherwise: () => void): void {
  const state = window.history.state as Record<string, unknown> | null
  const behind = state?.[BEHIND]
  if (typeof behind === 'string' && isBehind(behind)) window.history.go(-behindBy(state))
  else otherwise()
}

/** What had the keyboard as the page shown was opened: the link pressed, say; nothing for the first page, which no press opened. */
let keysOpenedFrom: Element | null = null
const keepKeysOpenedFrom = (): void => void (keysOpenedFrom = document.activeElement)

/**
 * Whether nobody took the keyboard since the page shown was opened: nothing has it, or what the page was opened from, or
 * a control that was given it as the one that had it went with the page before.
 * What takes the keyboard as its page opens asks this first: it may come long after the page, its code still loading,
 * and the keyboard is then where the person put it meanwhile.
 */
export function keysUntaken(): boolean {
  const now = document.activeElement
  return now === null || now === document.body || now === keysOpenedFrom || landedOn(now)
}

/** Back or Forward: the route is read again, and the page goes back to where it was scrolled on that entry. */
function onPopState(): void {
  // The address is already the one Back or Forward reached: loaded anew, it is the new build's.
  if (isOutdated()) return reloadPage()
  keepKeysOpenedFrom()
  notify()
  restoreScroll()
}

/** Back or Forward onto a page the browser kept as it was left (its back/forward cache): one of an old build loads anew. */
function onPageShow(event: PageTransitionEvent): void {
  if (event.persisted && isOutdated()) reloadPage()
}

function subscribe(listener: () => void): () => void {
  // `popstate` covers Back/Forward; the History API does not fire it for our own pushes, which is
  // why `go` notifies directly.
  if (listeners.size === 0) {
    window.addEventListener('popstate', onPopState)
    window.addEventListener('pageshow', onPageShow)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      window.removeEventListener('popstate', onPopState)
      window.removeEventListener('pageshow', onPageShow)
    }
  }
}

/** A new entry of another page opens at its top: only Back and Forward bring a page back to where it was scrolled. */
function scrollToTop(): void {
  stopRestore()
  window.scrollTo(0, 0)
}

/** Where a history entry keeps how far its page was scrolled when it was left. */
const SCROLL = 'openagent:scroll'

/** Leaving the page for another entry: the entry keeps how far the page was scrolled. */
function keepScroll(): void {
  window.history.replaceState({ ...window.history.state, [SCROLL]: window.scrollY }, '')
}

let stopRestore = (): void => {}

/** Scroll to where the entry was left once the page is tall enough again: drawn from its reads, it is short for a moment. */
function restoreScroll(): void {
  stopRestore()
  const y: unknown = window.history.state?.[SCROLL]
  if (typeof y !== 'number' || y <= 0) return
  stopRestore = placeWhileDrawn(document.body, stop => {
    if (document.documentElement.scrollHeight - window.innerHeight < y) return
    window.scrollTo(0, y)
    stop()
  })
}

/** Name a part of the page shown in its address (`#default`), in place of the part named before: no step to go Back over. */
export function nameInAddress(id: string): void {
  window.history.replaceState(window.history.state, '', `#${id}`)
}

const currentUrl = (): string => window.location.pathname + window.location.search

/** The route, with its projects named by `projects`: what the address names changes when they do. */
export function useRoute(projects: ProjectAddresses): {
  route: Route
  /** Navigate to `next`, a new history entry. Keeps what the page mirrored into the query when
   *  `keepQuery` is set — for a change of the picked project alone (#1513), or Settings opening or
   *  closing over the page. With `beside`, `next` is a page of the same thing as the one shown (a
   *  ticket's other tab): it is entered from where the one shown was, so a return goes there. */
  go: (next: Route, options?: { keepQuery?: boolean; beside?: boolean }) => void
  /** Write `next` in place of the current history entry, keeping what the page wrote to it: a
   *  correction or a pick the page keeps, not a step to go Back to. With `query`, that is the page's
   *  own query; without, the one it has stays. With `move`, `next` is another page all the same
   *  (Settings' entries), which a page of an old build loads anew. */
  adjust: (next: Route, query?: string, options?: { move?: boolean }) => void
} {
  const current = useSyncExternalStore(subscribe, currentUrl, () => '/')
  const route = parseRoute(current, projects)

  const go = (next: Route, options?: { keepQuery?: boolean; beside?: boolean }) => {
    const url = options?.keepQuery ? keepPageQuery(formatRoute(next, projects), window.location.search) : formatRoute(next, projects)
    // Going where you already are is not a history entry.
    if (url === current) return
    // A new page opens at its top, Settings too; a change of the query alone leaves it where it was scrolled.
    const otherPage = new URL(url, window.location.href).pathname !== window.location.pathname
    keepScroll()
    push(url, options?.beside ?? false)
    if (otherPage) scrollToTop()
    keepKeysOpenedFrom()
    // A page of an old build: the entry is written as any, and loaded anew, the new build's.
    if (isOutdated()) return reloadPage()
    notify()
  }

  const adjust = (next: Route, query = window.location.search, options?: { move?: boolean }) => {
    const url = keepPageQuery(formatRoute(next, projects), query)
    if (url === current) return
    window.history.replaceState(window.history.state, '', url)
    if (options?.move) {
      if (isOutdated()) return reloadPage()
      keepKeysOpenedFrom()
    }
    notify()
  }

  return { route, go, adjust }
}

