import { useEffect, useRef, type ReactNode, type Ref } from 'react'
import { inPlace } from '@openagt/util-ui-elements'
import { placeWhileDrawn } from '../../lib/place-while-drawn.js'
import { nameInAddress } from '../../lib/use-route.js'

/**
 * The words of a heading as a link to it on its page (`#default`), to copy or to open in a new tab.
 * A press scrolls to it and names it in the address in place of the one shown, so Back still goes to
 * the page before. A page opened at that address scrolls to it, and keeps it in its place while what
 * stands over it is still being drawn.
 */
export function HashLink({ id, ref, children }: { id: string; ref?: Ref<HTMLAnchorElement> | undefined; children: ReactNode }) {
  const at = useRef<HTMLSpanElement>(null)
  const scroll = () => at.current?.scrollIntoView({ block: 'start' })
  useEffect(() => {
    if (window.location.hash !== `#${id}`) return
    return placeWhileDrawn(at.current?.closest('[data-slot=scroll-area-content]') ?? document.body, scroll)
  }, [id])
  return (
    <span ref={at} id={id} className="scroll-mt-6">
      <a
        ref={ref}
        href={`#${id}`}
        onClick={inPlace(() => {
          nameInAddress(id)
          scroll()
        })}
        className="focus-ring rounded-sm hover:underline"
      >
        {children}
      </a>
    </span>
  )
}
