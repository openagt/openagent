import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@openagt/util-ui-elements'
import { useModuleHost } from '@openagt/ui/module'
import { withBridge } from '../src/bridge.js'
import { boundsOf, type Board, type Design } from '../src/design.js'
import { thumbSide } from '../src/thumb-sides.js'
import { BoardBox, BoardSkeleton } from './BoardSkeleton.js'
import type { CanvasAt } from './DesignCanvas.js'
import { Dots, GROUND } from './Dots.js'
import { thumbAhead, useBoardHtml, useBoardThumb, type BoardAt } from './lib/client.js'
import { fitView } from './lib/viewport.js'

/** How far from the window a card's picture starts to be drawn: a card about to be scrolled to is ready, the rest of a long page costs nothing. */
const NEAR = '300px'

/**
 * A design drawn small, as its card shows it: every board where the canvas has it, fitted to the
 * card's picture on the canvas's dots, the board picked with its green ring. Nothing in it is
 * pressed: the card opens the design. Each board is a small picture the server keeps of it, as long
 * as the card shows it, read once the card is in the window, or near it, a light skeleton until it
 * is there; the server draws it ahead while the card is farther. One not written yet is a grey board.
 */
export function MiniDesign({ design, written, at, padding = 16, className }: { design: Design; written: Readonly<Record<string, string>>; at: CanvasAt; padding?: number; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const element = box.current
    // A page with no layout (a test's) has no size to watch.
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => entry && setSize({ w: entry.contentRect.width, h: entry.contentRect.height }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // In the window, or near it, once: its boards stay drawn from then on. Undefined until the page says. A page that cannot say (a test's) draws them at once.
  const [near, setNear] = useState<boolean | undefined>(typeof IntersectionObserver === 'undefined' || undefined)
  useEffect(() => {
    const element = box.current
    if (near || !element) return
    const observer = new IntersectionObserver(entries => setNear(entries.some(entry => entry.isIntersecting)), { rootMargin: NEAR })
    observer.observe(element)
    return () => observer.disconnect()
  }, [near])
  const host = useModuleHost()
  const bounds = boundsOf(design.boards)
  const view = size.w > 0 ? fitView(bounds, size.w, size.h, 1, padding) : undefined
  const scale = view?.scale ?? 0
  // How long each board's picture is: as long as the card shows the board, in the screen's pixels.
  const pixels = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1
  const sideOf = (board: Board): number => thumbSide(Math.max(board.w, board.h) * scale * pixels)
  // Far from the window, its pictures are drawn ahead, for when it comes near: looked at on every render, each asked once (`thumbAhead`).
  useEffect(() => {
    if (near !== false || !view) return
    for (const board of design.boards) {
      const stamp = written[board.file]
      if (stamp !== undefined) thumbAhead(host, { ...at, file: board.file, stamp }, board, sideOf(board))
    }
  })
  return (
    <div
      ref={box}
      aria-hidden
      className={cn('pointer-events-none relative overflow-hidden', className)}
      style={GROUND}
    >
      {/* The canvas's dots at the picture's zoom, as the canvas draws them at that zoom. */}
      {view && <Dots view={view} />}
      {view &&
        design.boards.map(board => {
          const left = board.x * scale + view.x
          const top = board.y * scale + view.y
          const stamp = written[board.file]
          return (
            // Far from the window, the shape of a page and no more; near, its picture, a skeleton over it until it is there.
            <BoardBox
              key={board.file}
              waited={stamp !== undefined && near === true}
              className={cn('absolute overflow-hidden rounded-[2px] shadow-sm ring-1 ring-hairline', design.picked === board.file && 'ring-2 ring-success')}
              style={{ left, top, width: board.w * scale, height: board.h * scale }}
            >
              {stamp === undefined ? <div data-unwritten className="size-full bg-muted" /> : near ? <MiniBoard board={board} at={{ ...at, file: board.file, stamp }} side={sideOf(board)} scale={scale} /> : <BoardSkeleton />}
            </BoardBox>
          )
        })}
    </div>
  )
}

/**
 * One board of a card's picture: the small picture the server keeps of it, `side` long, there at
 * once. Where the server has none to give (no Chrome on its computer to draw with), its page itself,
 * as below.
 */
function MiniBoard({ board, at, side, scale }: { board: Board; at: BoardAt; side: number; scale: number }) {
  const host = useModuleHost()
  const src = useBoardThumb(host, at, board, side)
  if (src === undefined) return null
  if (src === null) return <MiniPage board={board} at={at} scale={scale} />
  return <img alt="" draggable={false} src={src} className="block size-full bg-white" />
}

/**
 * A board's page in a sandboxed frame of its own size, drawn small, with no web font (at this size
 * its letters are not read, and every board of every card would ask for its own).
 */
function MiniPage({ board, at, scale }: { board: Board; at: BoardAt; scale: number }) {
  const host = useModuleHost()
  const html = useBoardHtml(host, at, 'picture')
  const srcDoc = useMemo(() => (typeof html === 'string' ? withBridge(html, undefined) : undefined), [html])
  if (srcDoc === undefined) return null
  return (
    <div className="origin-top-left" style={{ transform: `scale(${scale})` }}>
      <iframe title={board.title} tabIndex={-1} sandbox="allow-scripts" srcDoc={srcDoc} style={{ width: board.w, height: board.h }} className="block border-0 bg-white" />
    </div>
  )
}
