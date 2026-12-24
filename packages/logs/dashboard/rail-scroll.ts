import { useEffect, useState, type RefObject } from 'react'

const NONE: ReadonlySet<string> = new Set()

/**
 * The parts of the list whose label is held at the top of the sidebar's one scroll now, its rows
 * going under it. Read from the page as it scrolls: an element under `content` with `data-rail-part`
 * is a part of the list (its label first, sticking at the top while its rows pass), and the scroll is
 * the nearest scroll area's. A label is held once its part's top has passed the top of the scroll.
 * `parts` says what the list holds, so a part that comes or goes is read at once.
 */
export function useStuckParts(content: RefObject<HTMLElement | null>, parts: string): ReadonlySet<string> {
  const [stuck, setStuck] = useState(NONE)
  useEffect(() => {
    const viewport = content.current?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')
    if (!viewport) return
    const read = () => {
      const top = viewport.getBoundingClientRect().top
      const now = new Set<string>()
      for (const part of content.current?.querySelectorAll<HTMLElement>('[data-rail-part]') ?? []) {
        const box = part.getBoundingClientRect()
        const padding = Number.parseFloat(getComputedStyle(part).paddingTop) || 0
        if (viewport.scrollTop > 0 && box.top + padding < top && box.bottom > top) now.add(part.dataset['railPart']!)
      }
      setStuck(was => (was.size === now.size && [...now].every(part => was.has(part)) ? was : now))
    }
    read()
    viewport.addEventListener('scroll', read, { passive: true })
    return () => viewport.removeEventListener('scroll', read)
  }, [content, parts])
  return stuck
}
