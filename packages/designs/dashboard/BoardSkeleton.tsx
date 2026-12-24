import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { cn } from '@openagt/util-ui-elements'

// A board's place while its page is on its way (its file read, its frame loading): light, as a
// board is, with the shape of a page on it, where the canvas drew a dark, empty box.

/** The longest a skeleton stands for a page that does not finish loading (a picture that never comes): then the page shows as far as it got. */
const MOST_MS = 8_000

/**
 * The shape of a page, on a board's ground: a head, two lines and a block, drawn only once the wait
 * has lasted a moment, pulsing slowly. Each is placed and sized as a part of its box, so it is the
 * same picture on a board of any size, at any zoom. It takes no press: what is under it does.
 */
export function BoardSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden data-board-skeleton className={cn('pointer-events-none absolute inset-0 bg-white', className)}>
      <div className={cn(LINE, 'top-[10%] h-[5%] w-[35%]')} />
      <div className={cn(LINE, 'top-[19%] h-[3%] w-[70%]')} />
      <div className={cn(LINE, 'top-[25%] h-[3%] w-[52%]')} />
      <div className={cn(LINE, 'top-[34%] h-[24%] w-[88%]')} />
    </div>
  )
}

const LINE = 'absolute left-[6%] animate-skeleton rounded-sm bg-neutral-200 motion-reduce:animate-skeleton-still'

/**
 * A board's box: what is drawn in it, and over it its skeleton from the moment a page is `waited`
 * for until its frame has its page, or its picture is there. The frame says so itself, as its page ends (the first word of
 * the bridge in it), before its pictures and its fonts have come: a page that draws its words at
 * once is not kept under a skeleton until its last font is there. Once shown, a page drawn again
 * (a board the agent rewrote) has no skeleton: the page it had stays until the new one is drawn.
 */
export function BoardBox({ waited, className, children, ...box }: ComponentProps<'div'> & { /** A page is on its way: the board's file is written, and its frame is drawn here. */ waited: boolean }) {
  const element = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  const waiting = waited && !shown
  useEffect(() => {
    if (!waiting) return
    const said = (event: MessageEvent) => {
      const frame = element.current?.querySelector('iframe')
      if (frame && event.source === frame.contentWindow) setShown(true)
    }
    window.addEventListener('message', said)
    const most = setTimeout(() => setShown(true), MOST_MS)
    return () => {
      window.removeEventListener('message', said)
      clearTimeout(most)
    }
  }, [waiting])
  return (
    // A frame's `load` does not bubble: it is caught on its way down. A page with no bridge to say it is there (none is drawn so) has loaded, at the latest. A card's board is a picture: there once it has loaded.
    <div {...box} ref={element} className={className} onLoadCapture={event => (event.target instanceof HTMLIFrameElement || event.target instanceof HTMLImageElement) && setShown(true)}>
      {children}
      {waiting && <BoardSkeleton />}
    </div>
  )
}
