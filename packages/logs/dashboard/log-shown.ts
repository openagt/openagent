import { useEffect, useState } from 'react'

/** How many sessions the sidebar's Log shows at first, and how many more each time it is scrolled to its end (#2980). */
export const LOG_PAGE = 25

/**
 * How many of the Log's rows are drawn: a page, and another at each `more`. `list` says whose sessions
 * they are: another list starts from a page again. The session open on the page, at `openAt` in the
 * order shown (-1 when not listed), is always drawn, in its place: the list grows by whole pages to
 * reach it, and keeps what it grew to.
 */
export function useLogShown(list: string, openAt: number): { shown: number; more: () => void } {
  const [grown, setGrown] = useState({ list, shown: LOG_PAGE })
  const shown = Math.max(grown.list === list ? grown.shown : LOG_PAGE, Math.ceil((openAt + 1) / LOG_PAGE) * LOG_PAGE)
  // Set as it is drawn, not in an effect: no frame shows the other list's count.
  if (grown.list !== list || grown.shown !== shown) setGrown({ list, shown })
  return { shown, more: () => setGrown({ list, shown: shown + LOG_PAGE }) }
}

/** How far under the foot of what is in view the end of the rows is when the next ones are drawn: they are there before a person gets to them. */
const AHEAD = '200px'

/**
 * Calls `reached` when the foot of the rows drawn comes into view of its scroll area, or near it:
 * the sidebar's, or the window, for a page that scrolls as one. Gives the `ref` of the element that
 * stands there. Watched anew each time `shown` changes: rows that do not fill a tall sidebar leave
 * their end in view, which the browser says once per watch. And each time another element stands
 * there: a list whose loading shape is held a moment over its answer is drawn anew after it.
 */
export function useEndReached(shown: number, there: boolean, reached: () => void): (element: HTMLElement | null) => void {
  const [end, setEnd] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!there || !end) return
    const watch = new IntersectionObserver(seen => seen.some(entry => entry.isIntersecting) && reached(), {
      root: end.closest('[data-slot="scroll-area-viewport"]'),
      rootMargin: `0px 0px ${AHEAD} 0px`,
    })
    watch.observe(end)
    return () => watch.disconnect()
  }, [end, shown, there]) // eslint-disable-line react-hooks/exhaustive-deps
  return setEnd
}
