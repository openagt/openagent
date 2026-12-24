/** How long a page is given to be drawn: its lists read, or remembered. */
const DRAWN_WITHIN_MS = 3000
/** What a person does to scroll themselves, which the page's own scrolling yields to. */
const OWN_SCROLL = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

/**
 * Scroll a page to its place while it is still being drawn: drawn from its reads, it is short for a
 * moment, and grows as they come in. `place` runs now and each time `content` changes its height,
 * until it calls `stop` (the returned function too), the person scrolls or presses something, or the
 * page has had its time.
 */
export function placeWhileDrawn(content: Element, place: (stop: () => void) => void): () => void {
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => place(stop))
  const stop = (): void => {
    observer?.disconnect()
    clearTimeout(timer)
    for (const event of OWN_SCROLL) window.removeEventListener(event, stop)
  }
  const timer = setTimeout(stop, DRAWN_WITHIN_MS)
  for (const event of OWN_SCROLL) window.addEventListener(event, stop, { passive: true })
  observer?.observe(content)
  place(stop)
  return stop
}
