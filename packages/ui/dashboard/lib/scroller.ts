import { useEffect, useRef, type RefObject } from 'react'

/** What scrolls `element`: its nearest ancestor that scrolls, or the page. */
export function scrollerOf(element: Element | null): Element | null {
  for (let at = element?.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at
  }
  return document.scrollingElement
}

/** What a person scrolls a page with, or starts something else with. */
const THEIRS = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const

/** Keep `element` where it now is on the screen, until what is answered is called or the person scrolls or presses on the page: {@link useHoldInPlace}. */
function holdInPlace(element: Element, above: Element): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  const { top } = element.getBoundingClientRect()
  const keep = (): void => {
    const off = element.getBoundingClientRect().top - top
    if (Math.abs(off) >= 1) scrollerOf(element)?.scrollBy({ top: off, behavior: 'instant' })
  }
  const resized = new ResizeObserver(keep)
  const release = (): void => {
    resized.disconnect()
    document.removeEventListener('scroll', keep, true)
    for (const type of THEIRS) document.removeEventListener(type, theirs, true)
  }
  // In what is open over the page (a dialog), they leave the page where it is.
  const theirs = (event: Event): void => {
    if (!(event.target instanceof Element && event.target.closest('[data-overlay]'))) release()
  }
  resized.observe(above)
  // A scroll that is not the person's: a box that takes the keyboard as it is drawn has the browser bring it into view.
  document.addEventListener('scroll', keep, true)
  for (const type of THEIRS) document.addEventListener(type, theirs, { capture: true, passive: true })
  return release
}

/**
 * Call it right before a press at `element` changes `above`, which stands over it: `element` keeps its place on the
 * screen, under the pointer, as `above` changes height, at once and as what it draws comes in. The page scrolls by as
 * much, as far as it can, until the person scrolls or presses on the page.
 */
export function useHoldInPlace(element: RefObject<Element | null>, above: RefObject<Element | null>): () => void {
  const release = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => release.current?.(), [])
  return () => {
    release.current?.()
    if (element.current && above.current) release.current = holdInPlace(element.current, above.current)
  }
}
