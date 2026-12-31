import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { AppWindow, CircleDot, Monitor, SquareDashed, X } from 'lucide-react'
import { OWN, type Area } from './capture.js'
import { NEEDS_SECURE } from './share.js'

// Capturing an area, as the Mac's ⌘⇧5: the panel has stepped out of the way, the page is dimmed
// under a bar at the top, and the person drags out a rectangle, its size at its corner. Enter, or
// the bar's Capture, takes it; Esc, or the bar's X, leaves. A corner dragged resizes it, a drag
// beside it starts another. The bar's other choices take the page, the screen or a video instead.

type Point = [x: number, y: number]

/** The smallest area taken, in CSS pixels each way: a press that moved a little is no area. */
const SMALLEST = 4

/** The rectangle between two points, inside the window. */
export function areaBetween(from: Point, to: Point, within: { width: number; height: number }): Area {
  const inside = ([x, y]: Point): Point => [Math.min(Math.max(x, 0), within.width), Math.min(Math.max(y, 0), within.height)]
  const [ax, ay] = inside(from)
  const [bx, by] = inside(to)
  return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(ax - bx), height: Math.abs(ay - by) }
}

const CORNERS = [
  { at: 'left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize', opposite: (a: Area): Point => [a.x + a.width, a.y + a.height] },
  { at: 'right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize', opposite: (a: Area): Point => [a.x, a.y + a.height] },
  { at: 'left-0 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize', opposite: (a: Area): Point => [a.x + a.width, a.y] },
  { at: 'right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize', opposite: (a: Area): Point => [a.x, a.y] },
] as const

export function AreaPicker({
  onTake,
  onPage,
  onScreen,
  onRecord,
  sharing,
  onLeave,
}: {
  /** Take this part of the page. */
  onTake: (area: Area) => void
  /** Take the whole page instead. */
  onPage: () => void
  /** Take a window or the whole screen instead, through the browser's prompt. */
  onScreen: () => void
  /** Record a video instead. */
  onRecord: () => void
  /** Whether this page may ask to share a screen: Screen and Record are off where it may not. */
  sharing: boolean
  /** Take nothing: back to the report. */
  onLeave: () => void
}) {
  const [area, setArea] = useState<Area | null>(null)
  const root = useRef<HTMLDivElement>(null)
  /** The corner that stays put while the pointer drags the opposite one. */
  const anchor = useRef<Point | null>(null)

  // The keyboard is the picker's while it is up, wherever the focus was.
  useEffect(() => {
    root.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onLeave()
      else if (event.key === 'Enter' && area && !(event.target instanceof HTMLButtonElement)) onTake(area)
      else return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [area, onLeave, onTake])

  const within = () => ({ width: window.innerWidth, height: window.innerHeight })
  const begin = (event: PointerEvent, from: Point) => {
    if (event.button !== 0) return
    anchor.current = from
    root.current?.setPointerCapture?.(event.pointerId)
  }
  const onMove = (event: PointerEvent) => {
    if (anchor.current) setArea(areaBetween(anchor.current, [event.clientX, event.clientY], within()))
  }
  const onUp = () => {
    anchor.current = null
    setArea(was => (was && was.width >= SMALLEST && was.height >= SMALLEST ? was : null))
  }
  // The size stands under the area's corner, or inside it where the window ends under it.
  const sizeInside = area !== null && area.y + area.height + 40 > within().height

  return (
    <div
      ref={root}
      {...{ [OWN]: '' }}
      role="dialog"
      aria-label="Capture an area"
      tabIndex={-1}
      className="report-bug-picker fixed inset-0 cursor-crosshair touch-none outline-none select-none"
      onPointerDown={event => {
        setArea(null)
        begin(event, [event.clientX, event.clientY])
      }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {area ? (
        <div data-testid="report-bug-area" className="report-bug-selection absolute" style={{ left: area.x, top: area.y, width: area.width, height: area.height }}>
          {CORNERS.map(corner => (
            <span
              key={corner.at}
              className={`report-bug-handle absolute size-2 rounded-xs bg-white ${corner.at}`}
              onPointerDown={event => {
                event.stopPropagation()
                begin(event, corner.opposite(area))
              }}
            />
          ))}
          <span className={`report-bug-chip absolute right-2 rounded-sm px-2 py-1 text-xs font-medium tabular-nums ${sizeInside ? 'bottom-2' : 'top-full mt-2'}`}>
            {Math.round(area.width)} × {Math.round(area.height)}
          </span>
        </div>
      ) : (
        <div className="report-bug-dim absolute inset-0" />
      )}
      <div role="toolbar" aria-label="Capture" className="report-bug-bar absolute top-4 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-1 rounded-lg p-1.5" onPointerDown={event => event.stopPropagation()}>
        <button type="button" className="report-bug-bar-choice focus-ring" onClick={onPage}>
          <AppWindow className="size-5" aria-hidden />
          Page
        </button>
        <button type="button" className="report-bug-bar-choice focus-ring" aria-pressed="true">
          <SquareDashed className="size-5" aria-hidden />
          Area
        </button>
        <button type="button" className="report-bug-bar-choice focus-ring" disabled={!sharing} title={sharing ? undefined : NEEDS_SECURE} onClick={onScreen}>
          <Monitor className="size-5" aria-hidden />
          Screen
        </button>
        <button type="button" className="report-bug-bar-choice focus-ring" disabled={!sharing} title={sharing ? undefined : NEEDS_SECURE} onClick={onRecord}>
          <CircleDot className="report-bug-record size-5" aria-hidden />
          Record
        </button>
        <span className="report-bug-bar-rule mx-1 my-1.5 w-px self-stretch" />
        <button type="button" className="report-bug-bar-go focus-ring h-8 rounded-md px-3 text-sm font-medium" disabled={!area} onClick={() => area && onTake(area)}>
          Capture
        </button>
        <button type="button" aria-label="Cancel" className="report-bug-bar-leave focus-ring flex size-8 items-center justify-center rounded-md" onClick={onLeave}>
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <p className="report-bug-chip pointer-events-none absolute top-24 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 text-xs whitespace-nowrap">Drag to select an area · Enter captures it · Esc cancels</p>
    </div>
  )
}
