import { useEffect, type RefObject } from 'react'

/** What scrolls `element`: its nearest ancestor that scrolls, or the page. */
export function scrollerOf(element: Element | null): Element | null {
  for (let at = element?.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at
  }
  return document.scrollingElement
}

/** While `active`, `element` keeps its place on the screen as `above`, which stands over it, changes height: the page scrolls by as much, as far as it can. */
export function useHeldInPlace(active: boolean, element: RefObject<Element | null>, above: RefObject<Element | null>): void {
  useEffect(() => {
    const held = element.current
    if (!active || !held || !above.current || typeof ResizeObserver === 'undefined') return
    const { top } = held.getBoundingClientRect()
    const resized = new ResizeObserver(() => scrollerOf(held)?.scrollBy({ top: held.getBoundingClientRect().top - top, behavior: 'instant' }))
    resized.observe(above.current)
    return () => resized.disconnect()
  }, [active, element, above])
}
