import { Fragment, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Button, Tooltip, TooltipContent, TooltipTrigger, cn } from '@openagt/ui/module'
import { boundsOf, type Design } from '../src/design.js'
import { BoardFrame } from './BoardFrame.js'
import { Dots, GROUND } from './Dots.js'
import { FIT_PADDING, fitView, panBy, percent, wheelAsk, zoomAt, ZOOM_STEP, type View } from './lib/viewport.js'

// A design's boards on a dotted canvas, panned and zoomed as a design tool's: a drag pans, a
// trackpad's two fingers pan, a pinch or a mouse's wheel zooms at the cursor, and the toolbar's
// − / % / + / Fit zoom at the middle. Each board's title stands above it at one size whatever the
// zoom, and the board picked has a green ring. A board is a frame, which takes every wheel and
// pointer event over it: a clear cover lies over each board, so the canvas gets them, and a double
// click lifts a board's cover, to use the board itself, until Escape or a click beside it. While
// the canvas pans, one cover lies over everything.

/** Where a design's boards are read from. */
export interface CanvasAt {
  projectId: string
  session?: string | undefined
  folder: string
}

/**
 * The room a fit leaves around the boards: the boards and the titles above them stand in the middle
 * of what the toolbar leaves, with room around: above them their titles' line, under them the
 * toolbar's band (16 under it, 36 of its own).
 */
const FIT_ROOM = { top: FIT_PADDING + 20, right: FIT_PADDING, bottom: FIT_PADDING + 52, left: FIT_PADDING }

/** How far a press may move and still be a click, not a drag. */
const CLICK_SLOP = 3

export function DesignCanvas({
  design,
  written,
  at,
  writing,
  fitKey,
  tools,
  className,
}: {
  design: Design
  /** The boards written so far, each with its file's mark. */
  written: Readonly<Record<string, string>>
  at: CanvasAt
  /** The board its session is writing now, by its file. */
  writing?: string | undefined
  /** The canvas fits its boards again when this changes (another design shown). */
  fitKey: string
  /** Presses of the toolbar's own, before its zoom: the room for more tools. */
  tools?: ReactNode
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setViewState] = useState<View | null>(null)
  // The person moved the canvas: it no longer fits itself to boards that come or move.
  const moved = useRef(false)
  const viewRef = useRef<View | null>(null)
  viewRef.current = view
  const setView = (next: View) => {
    moved.current = true
    setViewState(next)
  }
  const [panning, setPanning] = useState(false)
  const [entered, setEntered] = useState<string | null>(null)
  const bounds = boundsOf(design.boards)
  const boundsKey = `${bounds.x}:${bounds.y}:${bounds.w}:${bounds.h}`

  useLayoutEffect(() => {
    const element = box.current
    // A page with no layout (a test's) has no size to watch.
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => entry && setSize({ w: entry.contentRect.width, h: entry.contentRect.height }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    moved.current = false
    setEntered(null)
  }, [fitKey])
  useEffect(() => {
    if (size.w === 0 || size.h === 0) return
    setViewState(was => (was === null || !moved.current ? fitView(bounds, size.w, size.h, 1, FIT_ROOM) : was))
    // `boundsKey` says all of `bounds` that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, boundsKey, fitKey])

  // The wheel and Safari's pinch: listened to here, not through React, so their scroll of the page can be stopped.
  useEffect(() => {
    const element = box.current
    if (!element) return
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = element.getBoundingClientRect()
      return [event.clientX - rect.left, event.clientY - rect.top] as const
    }
    const onWheel = (event: WheelEvent) => {
      const current = viewRef.current
      if (!current) return
      event.preventDefault()
      const ask = wheelAsk(event)
      setView('zoom' in ask ? zoomAt(current, ...local(event), ask.zoom) : panBy(current, ask.pan.dx, ask.pan.dy))
    }
    let gestureScale = 1
    const onGestureStart = (event: Event) => {
      event.preventDefault()
      gestureScale = 1
    }
    const onGestureChange = (event: Event) => {
      const current = viewRef.current
      const gesture = event as Event & { scale: number; clientX: number; clientY: number }
      if (!current) return
      event.preventDefault()
      setView(zoomAt(current, ...local(gesture), gesture.scale / gestureScale))
      gestureScale = gesture.scale
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    element.addEventListener('gesturestart', onGestureStart)
    element.addEventListener('gesturechange', onGestureChange)
    return () => {
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('gesturestart', onGestureStart)
      element.removeEventListener('gesturechange', onGestureChange)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (entered === null) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEntered(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [entered])

  const drag = useRef<{ id: number; x: number; y: number; from: View; dragged: boolean } | null>(null)
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.button !== 0 && event.button !== 1) || !view) return
    if ((event.target as HTMLElement).closest('[data-canvas-tools]')) return
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: view, dragged: false }
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = drag.current
    if (!press || press.id !== event.pointerId) return
    const dx = event.clientX - press.x
    const dy = event.clientY - press.y
    if (!press.dragged && Math.hypot(dx, dy) < CLICK_SLOP) return
    // Held from its first move as a drag, not before: a click and a double click stay the board's cover's.
    if (!press.dragged) {
      event.currentTarget.setPointerCapture(event.pointerId)
      setPanning(true)
    }
    press.dragged = true
    setView(panBy(press.from, dx, dy))
  }
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = drag.current
    if (!press || press.id !== event.pointerId) return
    drag.current = null
    setPanning(false)
    // A click, not a drag, beside the board in use hands the canvas back.
    if (!press.dragged && !(event.target as HTMLElement).closest('[data-board-cover]')) setEntered(null)
  }

  const middle = (factor: number) => view && setView(zoomAt(view, size.w / 2, size.h / 2, factor))

  return (
    <div
      ref={box}
      role="application"
      aria-label={`${design.title}: its boards on a canvas`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={GROUND}
      className={cn('relative min-h-0 touch-none overflow-hidden select-none', panning ? 'cursor-grabbing' : 'cursor-grab', className)}
    >
      {view && (
        <>
          <Dots view={view} />
          <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
            {design.boards.map(board => (
              <div key={board.file} className="absolute overflow-hidden shadow-sm" style={{ left: board.x, top: board.y, width: board.w, height: board.h }}>
                <BoardFrame board={board} at={{ ...at, file: board.file, stamp: written[board.file] }} writing={board.file === writing} />
              </div>
            ))}
          </div>
          {design.boards.map(board => {
            const left = board.x * view.scale + view.x
            const top = board.y * view.scale + view.y
            const width = board.w * view.scale
            const height = board.h * view.scale
            const picked = design.picked === board.file
            const inUse = entered === board.file
            return (
              <Fragment key={board.file}>
                <div className="pointer-events-none absolute truncate text-xs text-muted-foreground" style={{ left, top: top - 20, width: Math.max(width, 96) }}>
                  {board.title}
                  {picked && <span className="ml-1.5 font-medium text-success">Picked</span>}
                </div>
                <div
                  data-board-cover
                  aria-hidden
                  title={inUse ? undefined : 'Double-click to use the board'}
                  onDoubleClick={() => setEntered(board.file)}
                  className={cn(
                    'absolute ring-1 ring-hairline',
                    picked && 'ring-2 ring-success',
                    board.file === writing && 'ring-2 ring-info',
                    inUse && 'pointer-events-none ring-2 ring-primary',
                  )}
                  style={{ left, top, width, height }}
                />
              </Fragment>
            )
          })}
        </>
      )}
      {/* While it pans, nothing under the pointer is a frame's: the drag goes on over every board. */}
      {panning && <div data-pan-cover className="absolute inset-0" />}
      {view && (
        <div data-canvas-tools className="absolute bottom-4 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline">
          {tools}
          <Press label="Zoom out" onClick={() => middle(1 / ZOOM_STEP)}>
            <Minus aria-hidden className="size-4" />
          </Press>
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="sm" aria-label={`Zoom ${percent(view.scale)}: to 100%`} className="w-14 justify-center tabular-nums" onClick={() => middle(1 / view.scale)} />}>{percent(view.scale)}</TooltipTrigger>
            <TooltipContent>Zoom to 100%</TooltipContent>
          </Tooltip>
          <Press label="Zoom in" onClick={() => middle(ZOOM_STEP)}>
            <Plus aria-hidden className="size-4" />
          </Press>
          <Button variant="ghost" size="sm" onClick={() => setView(fitView(bounds, size.w, size.h, 1, FIT_ROOM))}>
            Fit
          </Button>
        </div>
      )}
    </div>
  )
}

function Press({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} />}>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
