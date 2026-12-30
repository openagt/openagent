import { useSyncExternalStore } from 'react'

// Below this the screen is a phone's: the sidebar is a sheet over the page (shadcn's default), and
// the panes lie over the page. Word for word the question Tailwind's `max-md` asks, so the
// classes and this never disagree: a rem here follows the browser's own font size, as it does there.
const PHONE = '(width < 48rem)'

// Below this a page beside the sidebar has no room for a row's name, its facts and its presses on one line: what
// Tailwind's `max-lg` asks.
const NARROW = '(width < 64rem)'

// A mouse on a screen wider than a phone's: what shows only under the pointer can be reached there, and nowhere else.
const HOVERS = '(width >= 48rem) and (hover: hover) and (pointer: fine)'

// jsdom has no matchMedia; wide and with a mouse there rather than throwing.
const query = (media: string) => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(media) : undefined)

/** Whether the screen is a phone's, now. */
export const isMobileScreen = () => query(PHONE)?.matches ?? false

const isNarrowScreen = () => query(NARROW)?.matches ?? false

const isHoverScreen = () => query(HOVERS)?.matches ?? true

const watching = (media: string) => (listener: () => void) => {
  const mql = query(media)
  mql?.addEventListener('change', listener)
  return () => mql?.removeEventListener('change', listener)
}
const watchPhone = watching(PHONE)
const watchNarrow = watching(NARROW)
const watchHovers = watching(HOVERS)

/** Whether the screen is a phone's, read at the first paint: the app has no server render to agree with. */
export function useIsMobile() {
  return useSyncExternalStore(watchPhone, isMobileScreen, () => false)
}

/** Whether the screen is too narrow for a row's name, facts and presses on one line, a phone's too. */
export function useIsNarrow() {
  return useSyncExternalStore(watchNarrow, isNarrowScreen, () => false)
}

/** Whether a press may wait for the pointer to show: there is a mouse, and the screen is no phone's. */
export function useHovers() {
  return useSyncExternalStore(watchHovers, isHoverScreen, () => true)
}
