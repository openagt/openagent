import { useEffect, useEffectEvent, type RefObject } from 'react'

/** How near the top or the bottom of what scrolls a drag starts scrolling it, in pixels: a browser waits for its last 20 or so. */
const EDGE = 120
/** How fast it scrolls at the edge itself and past it, in pixels a second; slower the further from it. */
const SPEED = 1200

/** How fast a drag at `y` scrolls a scroller standing from `top` to `bottom`, in pixels a second: up below 0, down above it. */
export function scrollSpeed(y: number, { top, bottom }: { top: number; bottom: number }): number {
  // On a low window, the middle half still scrolls nothing.
  const edge = Math.min(EDGE, (bottom - top) / 4)
  if (edge <= 0) return 0
  const depth = (distance: number): number => Math.min(1, Math.max(0, 1 - distance / edge))
  return SPEED * (depth(bottom - y) - depth(y - top))
}

/** What scrolls `element`: its nearest ancestor that scrolls, or the page. */
function scrollerOf(element: Element | null): Element | null {
  for (let at = element?.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at
  }
  return document.scrollingElement
}

/**
 * While `active`, a drag is followed over the whole page, not only over what it can land on (#3250).
 * `over` says whether it can be dropped where it is; what scrolls `within` scrolls while the
 * pointer is near its top or bottom, or past them.
 */
export function usePageDrag(active: boolean, within: RefObject<Element | null>, { over, drop }: { over: (event: DragEvent) => boolean; drop: () => void }): void {
  const onOver = useEffectEvent((event: DragEvent) => {
    if (over(event)) event.preventDefault()
  })
  const onDrop = useEffectEvent((event: DragEvent) => {
    event.preventDefault()
    drop()
  })
  useEffect(() => {
    if (!active) return
    // Where the pointer is; none until it has moved, and once it is out of the window.
    let y: number | undefined
    const listening = new AbortController()
    const { signal } = listening
    document.addEventListener(
      'dragover',
      event => {
        y = event.clientY
        onOver(event)
      },
      { signal },
    )
    document.addEventListener(
      'dragleave',
      event => {
        // Between two elements of the page, it names the one entered.
        if (!event.relatedTarget) y = undefined
      },
      { signal },
    )
    document.addEventListener('drop', event => onDrop(event), { signal })

    const scroller = scrollerOf(within.current)
    let last = performance.now()
    // A scroll position may be kept in whole pixels: what is left of one goes to the next frame.
    let rest = 0
    const scroll = (now: number): void => {
      const seconds = Math.min(now - last, 50) / 1000
      last = now
      if (scroller && y !== undefined) {
        const box = scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
        const speed = scrollSpeed(y, box)
        rest = speed === 0 ? 0 : rest + speed * seconds
        const whole = Math.trunc(rest)
        rest -= whole
        if (whole !== 0) scroller.scrollBy({ top: whole, behavior: 'instant' })
      }
      frame = requestAnimationFrame(scroll)
    }
    let frame = requestAnimationFrame(scroll)
    return () => {
      listening.abort()
      cancelAnimationFrame(frame)
    }
  }, [active, within])
}
