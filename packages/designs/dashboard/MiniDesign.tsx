import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@openagt/ui/module'
import { boundsOf, type Design } from '../src/design.js'
import { BoardFrame } from './BoardFrame.js'
import type { CanvasAt } from './DesignCanvas.js'
import { Dots, GROUND } from './Dots.js'
import { fitView } from './lib/viewport.js'

/**
 * A design drawn small, as its card shows it: every board where the canvas has it, fitted to the
 * card's picture on the canvas's dots at that zoom, the board picked with its green ring. Nothing in it is
 * pressed: the card opens the design.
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
  const bounds = boundsOf(design.boards)
  const view = size.w > 0 ? fitView(bounds, size.w, size.h, 1, padding) : undefined
  const scale = view?.scale ?? 0
  return (
    <div
      ref={box}
      aria-hidden
      className={cn('pointer-events-none relative overflow-hidden', className)}
      style={GROUND}
    >
      {/* The canvas's dots, scaled and placed as the boards are: the canvas's ground at the picture's zoom. */}
      {view && <Dots view={view} />}
      {view &&
        design.boards.map(board => {
          const left = board.x * scale + view.x
          const top = board.y * scale + view.y
          return (
            <div
              key={board.file}
              className={cn('absolute overflow-hidden rounded-[2px] shadow-sm ring-1 ring-hairline', design.picked === board.file && 'ring-2 ring-success')}
              style={{ left, top, width: board.w * scale, height: board.h * scale }}
            >
              <div className="origin-top-left" style={{ transform: `scale(${scale})` }}>
                <BoardFrame board={board} at={{ ...at, file: board.file, stamp: written[board.file] }} />
              </div>
            </div>
          )
        })}
    </div>
  )
}
