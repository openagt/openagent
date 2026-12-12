import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Button, HoverCard, HoverCardContent, HoverCardTrigger, Tooltip, TooltipContent, TooltipTrigger, cn, typedInto } from '@openagt/ui/module'
import type { BoardSays, PickedElement } from '../src/bridge.js'
import { boundsOf, pickedOption, type Board, type Design } from '../src/design.js'
import type { NewComment } from '../src/server.js'
import { MARK_COLOURS, marksSvg, owed, type Comment, type Mark } from '../src/thread.js'
import { AskCard, type Reach } from './AskCard.js'
import { BoardFrame, type BoardLink } from './BoardFrame.js'
import { CommentHover } from './CommentCard.js'
import { Dots, GROUND } from './Dots.js'
import { penTo, pinAt, shapeOf, titleTop, toBoard, toScreen, toWindow, TOOL_KEYS, type Placed, type Point, type Tool } from './lib/annotate.js'
import type { Sent } from './lib/comments.js'
import { NO_PEOPLE, type People } from './lib/people.js'
import { Toolbar } from './Toolbar.js'
import { FIT_PADDING, fitView, panBy, percent, wheelAsk, zoomAt, ZOOM_STEP, type View } from './lib/viewport.js'

// A design's boards on a dotted canvas, panned and zoomed as a design tool's: a drag pans, a
// trackpad's two fingers pan, a pinch or a mouse's wheel zooms at the cursor, and the foot's − / %
// / + / Fit zoom at the middle. Each board's title stands above it, and the option picked has a
// green ring. A design of page boards is shown as a page instead: one board, as wide as the view,
// scrolled within. A board is a frame, which takes every wheel and pointer event over it: a clear
// cover lies over each board, so the canvas gets them, and a double click lifts a board's cover, to
// use the board itself, until Escape or a click beside it.
//
// The foot's tools mark the boards up: Select picks an element of a board (the board says which,
// through its bridge) or, by its title, the whole board; the pen and the shapes draw on a board, in
// its own pixels; a sticky note is written where it is pressed; and Ask the agent sends what is
// picked, with what is drawn, to the session that made the design. Each comment is a pin on its
// board, its card on hover.

/** Whose design it is: its project, and its folder. */
export interface CanvasAt {
  projectId: string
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

/** Narrower than this, the foot's Ask the agent is its mark alone, and a page has less room around it. */
const NARROW = 560

/** The room around a page board in the page view, and under it for the foot. */
const PAGE_ROOM = { wide: 24, narrow: 8, foot: 64 }

/** What is picked: an element of a board, or the whole board, and where it was pressed. */
interface Picked {
  file: string
  element?: PickedElement
  at: Point
}

/** An ask or a note being written: about what, and where its card is. A note may be on no board, on the canvas beside them. */
interface Draft {
  kind: 'ask' | 'note'
  /** The board, by its file; none for a note on the canvas, `at` then in the canvas's own pixels. */
  file?: string
  element?: PickedElement
  at: Point
}

/** How long the pointer rests on a board before its title says it can be used. */
const USE_HINT_MS = 600
/** How a comment's marks are drawn while it is neither open nor pointed at: there, not in the way. */
const FAINT = 0.3

export function DesignCanvas({
  design,
  written,
  at,
  writing,
  fitKey,
  comments = [],
  people = NO_PEOPLE,
  focused,
  lit,
  onFocus,
  states = {},
  onState,
  onSend,
  reach,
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
  comments?: readonly Comment[]
  /** Who wrote in the comments, and the sessions they went to: their pins' cards name them. */
  people?: People
  /** The comment open, by its id: its marks are drawn clearly, its pin ringed. */
  focused?: string | undefined
  /** The comment pointed at beside the canvas (its card in the comments panel): its marks drawn clearly. */
  lit?: string | undefined
  onFocus?: (id: string | undefined) => void
  /** The state each board starts in, by its file: a link's, or the open comment's. */
  states?: Readonly<Record<string, string>>
  /** A board said its state. */
  onState?: (file: string, state: string) => void
  /** Send an ask or a note; without it, the canvas is looked at only. */
  onSend?: (comment: Omit<NewComment, 'folder'>) => Promise<Sent>
  /** The session an ask goes to, and what sending does to it. */
  reach?: Reach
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
  const [tool, setTool] = useState<Tool>('select')
  const [colour, setColour] = useState<string>(MARK_COLOURS[0])
  const [hover, setHover] = useState<{ file: string; element: PickedElement } | null>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [pending, setPending] = useState<{ file: string; marks: Mark[] } | null>(null)
  const [stroke, setStroke] = useState<{ file: string; mark: Mark } | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [scrolls, setScrolls] = useState<Record<string, Point>>({})
  const [live, setLive] = useState<Record<string, string>>({})
  const [pageFile, setPageFile] = useState<string | undefined>(undefined)
  // The board the pointer rests on, once it has a moment: its title says it can be used.
  const [resting, setResting] = useState<string | null>(null)
  const restTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The comment whose pin is pointed at: its marks drawn clearly.
  const [pinLit, setPinLit] = useState<string | undefined>(undefined)
  const links = useRef(new Map<string, BoardLink>())
  const compact = size.w > 0 && size.w < NARROW

  // A design whose every board is a page is shown as a page, one board at a time.
  const pages = design.boards.length > 0 && design.boards.every(board => board.page)
  const pageBoard = pages ? (design.boards.find(board => board.file === pageFile) ?? design.boards[0]!) : undefined
  const bounds = boundsOf(design.boards)
  const boundsKey = `${bounds.x}:${bounds.y}:${bounds.w}:${bounds.h}`
  const pickedBoard = pickedOption(design)?.board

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
    setPicked(null)
    setPending(null)
    setDraft(null)
  }, [fitKey])
  useEffect(() => {
    if (size.w === 0 || size.h === 0) return
    setViewState(was => (was === null || !moved.current ? fitView(bounds, size.w, size.h, 1, FIT_ROOM) : was))
    // `boundsKey` says all of `bounds` that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, boundsKey, fitKey])

  /** Every board as drawn now. */
  const placed: Placed[] = useMemo(() => {
    if (pageBoard) {
      const room = compact ? PAGE_ROOM.narrow : PAGE_ROOM.wide
      const scroll = scrolls[pageBoard.file] ?? [0, 0]
      return [{ file: pageBoard.file, left: room, top: room, w: Math.max(1, size.w - 2 * room), h: Math.max(1, size.h - room - PAGE_ROOM.foot), scale: 1, scrollX: scroll[0], scrollY: scroll[1] }]
    }
    if (!view) return []
    return design.boards.map(board => ({ file: board.file, left: board.x * view.scale + view.x, top: board.y * view.scale + view.y, w: board.w, h: board.h, scale: view.scale, scrollX: 0, scrollY: 0 }))
  }, [pageBoard, compact, scrolls, size.w, size.h, view, design.boards])
  const placedOf = (file: string) => placed.find(each => each.file === file)
  /** The canvas itself, placed as a board is, at its origin: where a note beside the boards stands. A page has none. */
  const canvas: Placed | undefined = view && !pageBoard ? { file: '', left: view.x, top: view.y, w: 0, h: 0, scale: view.scale, scrollX: 0, scrollY: 0 } : undefined
  const whereOf = (file: string | undefined) => (file === undefined ? canvas : placedOf(file))
  const rest = (file: string | null) => {
    clearTimeout(restTimer.current)
    if (file === null) setResting(null)
    else restTimer.current = setTimeout(() => setResting(file), USE_HINT_MS)
  }
  useEffect(() => () => clearTimeout(restTimer.current), [])
  const boardOf = (file: string): Board | undefined => design.boards.find(board => board.file === file)

  // The wheel and Safari's pinch: listened to here, not through React, so their scroll of the page can be stopped.
  const pageRef = useRef(pageBoard)
  pageRef.current = pageBoard
  useEffect(() => {
    const element = box.current
    if (!element) return
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = element.getBoundingClientRect()
      return [event.clientX - rect.left, event.clientY - rect.top] as const
    }
    const onWheel = (event: WheelEvent) => {
      const page = pageRef.current
      if (page) {
        // A page scrolls under its cover as it would bare.
        event.preventDefault()
        links.current.get(page.file)?.scrollBy(event.deltaX, event.deltaY)
        return
      }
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
      if (!current || pageRef.current) return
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

  // The tools' keys, Escape, and the undo of the last mark drawn.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typedInto(event.target)) return
      if (event.key === 'Escape') {
        if (draft) setDraft(null)
        else if (entered) setEntered(null)
        else if (pending || picked) {
          setPending(null)
          setPicked(null)
        } else if (focused !== undefined) onFocus?.(undefined)
        else setTool('select')
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        if (!pending) return
        event.preventDefault()
        setPending(pending.marks.length > 1 ? { ...pending, marks: pending.marks.slice(0, -1) } : null)
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || !onSend) return
      const keyed = TOOL_KEYS[event.key.toLowerCase()]
      if (keyed) setTool(keyed)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [draft, entered, pending, picked, focused, onFocus, onSend])

  useEffect(() => {
    if (hint === null) return
    const gone = setTimeout(() => setHint(null), 3_000)
    return () => clearTimeout(gone)
  }, [hint])

  const local = (event: { clientX: number; clientY: number }): Point => {
    const rect = box.current!.getBoundingClientRect()
    return [event.clientX - rect.left, event.clientY - rect.top]
  }

  // The canvas's own presses: a drag pans it, a click beside a board hands the canvas back.
  const drag = useRef<{ id: number; x: number; y: number; from: View; dragged: boolean; cover?: string } | null>(null)
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.button !== 0 && event.button !== 1) || !view || pageBoard) return
    // A press in a menu or a card the canvas opened, drawn elsewhere in the page, reaches it through React: not the canvas's.
    if (!event.currentTarget.contains(event.target as Node) || (event.target as HTMLElement).closest('[data-canvas-tools]')) return
    const cover = (event.target as HTMLElement).closest<HTMLElement>('[data-board-cover]')?.dataset['boardCover']
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: view, dragged: false, ...(cover !== undefined ? { cover } : {}) }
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
      setHover(null)
    }
    press.dragged = true
    setView(panBy(press.from, dx, dy))
  }
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = drag.current
    if (!press || press.id !== event.pointerId) return
    drag.current = null
    setPanning(false)
    if (press.dragged) return
    if (press.cover !== undefined && tool === 'select') void pickAt(press.cover, local(event))
    else if (press.cover === undefined && tool === 'sticky' && onSend && canvas) {
      // A sticky note goes anywhere: beside the boards, it stands on the canvas.
      const [x, y] = toBoard(canvas, local(event))
      setDraft({ kind: 'note', at: [Math.round(x), Math.round(y)] })
    } else if (press.cover === undefined) {
      // A click beside the boards hands the canvas back, lets go of what was picked, and closes the comment open.
      setEntered(null)
      setPicked(null)
      if (focused !== undefined) onFocus?.(undefined)
    }
  }

  /** Pick the element under a point of a board, as the board says it is. */
  const pickAt = async (file: string, point: Point) => {
    const where = placedOf(file)
    if (!where) return
    const element = await links.current.get(file)?.elementAt(...toWindow(where, point))
    setPicked({ file, ...(element ? { element } : {}), at: toBoard(where, point) })
    setHint(null)
  }

  // A cover's own presses, for the tools that draw or place on a board.
  const asking = useRef(0)
  const onCoverDown = (file: string) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !onSend) return
    const where = placedOf(file)
    if (!where) return
    const point = toBoard(where, local(event))
    if (tool === 'pen' || tool === 'arrow' || tool === 'box' || tool === 'circle') {
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      setStroke({ file, mark: tool === 'pen' ? { kind: 'pen', colour, points: [[Math.round(point[0]), Math.round(point[1])]] } : { kind: tool, colour, from: point, to: point } })
    } else if (tool === 'sticky') {
      event.stopPropagation()
      setDraft({ kind: 'note', file, at: [Math.round(point[0]), Math.round(point[1])] })
    } else if (pageBoard && tool === 'select') {
      // A page has no canvas to pan: a press picks.
      event.stopPropagation()
      void pickAt(file, local(event))
    }
  }
  const onCoverMove = (file: string) => (event: ReactPointerEvent<HTMLDivElement>) => {
    const where = placedOf(file)
    if (!where) return
    if (stroke && stroke.file === file) {
      const point = toBoard(where, local(event))
      setStroke({ file, mark: stroke.mark.kind === 'pen' ? penTo(stroke.mark, point) : { ...stroke.mark, to: point } })
      return
    }
    if (tool !== 'select' || drag.current?.dragged || !onSend) return
    // The element under the pointer, asked of the board at most once a frame.
    const ask = ++asking.current
    requestAnimationFrame(() => {
      if (ask !== asking.current) return
      void links.current
        .get(file)
        ?.elementAt(...toWindow(where, local(event)))
        .then(element => ask === asking.current && setHover(element ? { file, element } : null))
    })
  }
  const onCoverUp = () => {
    if (!stroke) return
    const mark = stroke.mark.kind === 'pen' ? stroke.mark : shapeOf(stroke.mark.kind, stroke.mark.colour, stroke.mark.from, stroke.mark.to)
    if (mark) setPending(was => (was && was.file === stroke.file ? { file: stroke.file, marks: [...was.marks, mark] } : { file: stroke.file, marks: [mark] }))
    setStroke(null)
  }

  /** Ask the agent: about what is picked, else the board drawn on, else the one board there is. */
  const ask = () => {
    const file = picked?.file ?? pending?.file ?? (design.boards.length === 1 || pageBoard ? (pageBoard ?? design.boards[0])!.file : undefined)
    if (file === undefined) return setHint('Pick an element, or a board by its title, or draw on one: then ask.')
    const where = placedOf(file)
    const marks = pending?.file === file ? pending.marks : []
    const element = picked?.file === file ? picked.element : undefined
    const pressed: Point = picked?.file === file ? picked.at : where ? toBoard(where, [where.left + 16, where.top + 16]) : [0, 0]
    setDraft({ kind: 'ask', file, ...(element ? { element } : {}), at: pinAt(element, marks, pressed) })
  }

  const send = async (text: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!draft || !onSend) return { ok: false, error: 'Nothing to send.' }
    const file = draft.file
    const marks = file !== undefined && pending?.file === file ? pending.marks : []
    const board = file !== undefined ? boardOf(file) : undefined
    const state = file !== undefined ? (live[file] ?? states[file]) : undefined
    const width = board?.page && file !== undefined ? placedOf(file)?.w : undefined
    const sent = await onSend({
      kind: draft.kind,
      ...(file !== undefined ? { board: file } : {}),
      text,
      at: draft.kind === 'ask' ? pinAt(draft.element, marks, draft.at) : draft.at,
      ...(state !== undefined ? { state } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(draft.element ? { element: draft.element } : {}),
      marks,
    })
    if (!sent.ok) return sent
    setDraft(null)
    setPicked(null)
    if (file !== undefined && pending?.file === file) setPending(null)
    setTool('select')
    onFocus?.(sent.comment.id)
    if (sent.warning !== undefined) setHint(sent.warning)
    return { ok: true }
  }

  const says = (file: string) => (said: BoardSays) => {
    if (said.designs === 'state') {
      setLive(was => ({ ...was, [file]: said.state }))
      onState?.(file, said.state)
    } else if (said.designs === 'scroll') setScrolls(was => ({ ...was, [file]: [said.x, said.y] }))
  }
  const linkOf = (file: string) => (link: BoardLink | null) => (link ? links.current.set(file, link) : links.current.delete(file))

  const middle = (factor: number) => view && setView(zoomAt(view, size.w / 2, size.h / 2, factor))
  const using = (file: string) => entered === file || (pageBoard !== undefined && tool === 'hand')
  const drawing = tool === 'pen' || tool === 'arrow' || tool === 'box' || tool === 'circle'

  /** Whether a comment's marks are drawn clearly: it is open, or its pin or its card is pointed at. */
  const isLit = (comment: Comment) => comment.id === focused || comment.id === lit || comment.id === pinLit
  /**
   * Whether a comment's marks fit the board as shown: the board in the view it was made on, a page
   * at the width it had. Clearly drawn, they are shown anyway, as the board is put in its view.
   */
  const fits = (comment: Comment, where: Placed) => {
    const shown = live[where.file] ?? states[where.file]
    return (comment.state === undefined || comment.state === shown) && (comment.width === undefined || Math.abs(comment.width - where.w) < 2)
  }

  /**
   * The marks over one board: every comment's, faint, and clear while it is open or pointed at;
   * then what was drawn and not sent yet, and what is being drawn.
   */
  const marksOver = (where: Placed) => {
    const width = Math.max(3, 2 / where.scale)
    const kept = comments.filter(comment => comment.board === where.file && comment.marks.length > 0 && (isLit(comment) || fits(comment, where)))
    const drawn = [...(pending?.file === where.file ? pending.marks : []), ...(stroke?.file === where.file ? [stroke.mark] : [])]
    if (kept.length === 0 && drawn.length === 0) return null
    return (
      <g key={where.file} transform={`translate(${where.left - where.scrollX * where.scale} ${where.top - where.scrollY * where.scale}) scale(${where.scale})`}>
        {kept.map(comment => (
          <g key={comment.id} data-marks={comment.id} data-lit={isLit(comment)} opacity={isLit(comment) ? 1 : FAINT} dangerouslySetInnerHTML={{ __html: marksSvg(comment.marks, width) }} />
        ))}
        {drawn.length > 0 && <g dangerouslySetInnerHTML={{ __html: marksSvg(drawn, width) }} />}
      </g>
    )
  }

  const outline = (file: string, element: PickedElement, tone: 'hover' | 'picked') => {
    const where = placedOf(file)
    if (!where) return null
    const [x, y] = toScreen(where, [element.rect.x, element.rect.y])
    const w = element.rect.w * where.scale
    const h = element.rect.h * where.scale
    return (
      <div aria-hidden data-outline={tone} className={cn('pointer-events-none absolute rounded-[3px]', tone === 'picked' ? 'outline-2 outline-offset-1 outline-info' : 'bg-info/5 outline-1 outline-info/70')} style={{ left: x, top: y, width: w, height: h }}>
        {tone === 'picked' && <span className="absolute top-full left-0 mt-1 rounded-sm bg-info px-1.5 py-px text-[11px] font-medium whitespace-nowrap text-white">{element.label}</span>}
      </div>
    )
  }

  const cardAt = (file: string | undefined, point: Point) => {
    const where = whereOf(file)
    const [x, y] = where ? toScreen(where, point) : [size.w / 2, size.h / 2]
    const height = draft?.kind === 'note' ? 230 : 320
    const top = y + 16 + height > size.h - 64 ? Math.max(8, y - height - 16) : y + 16
    return { left: Math.min(Math.max(8, x - 180), Math.max(8, size.w - 368)), top }
  }

  const zoom = view && !pageBoard && (
    <>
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
      {!compact && (
        <Button variant="ghost" size="sm" onClick={() => setView(fitView(bounds, size.w, size.h, 1, FIT_ROOM))}>
          Fit
        </Button>
      )}
    </>
  )

  return (
    <div
      ref={box}
      role="application"
      aria-label={`${design.title}: its boards on ${pageBoard ? 'a page' : 'a canvas'}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHover(null)}
      style={GROUND}
      className={cn('relative min-h-0 touch-none overflow-hidden select-none', pageBoard ? 'cursor-default' : panning || tool === 'hand' ? (panning ? 'cursor-grabbing' : 'cursor-grab') : tool === 'sticky' && onSend ? 'cursor-copy' : 'cursor-default', className)}
    >
      {view && !pageBoard && <Dots view={view} />}
      {view && !pageBoard && (
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
          {design.boards.map(board => (
            <div key={board.file} className="absolute overflow-hidden shadow-sm" style={{ left: board.x, top: board.y, width: board.w, height: board.h }}>
              <BoardFrame board={board} at={{ ...at, file: board.file, stamp: written[board.file] }} writing={board.file === writing} state={states[board.file]} onSays={says(board.file)} link={linkOf(board.file)} />
            </div>
          ))}
        </div>
      )}
      {pageBoard &&
        placed.map(where => (
          <div key={where.file} className="absolute overflow-hidden shadow-sm" style={{ left: where.left, top: where.top, width: where.w, height: where.h }}>
            <BoardFrame
              board={pageBoard}
              at={{ ...at, file: pageBoard.file, stamp: written[pageBoard.file] }}
              writing={pageBoard.file === writing}
              state={states[pageBoard.file]}
              onSays={says(pageBoard.file)}
              link={linkOf(pageBoard.file)}
              style={{ width: where.w, height: where.h }}
            />
          </div>
        ))}
      {placed.map(where => {
        const board = boardOf(where.file)!
        const width = where.w * where.scale
        const height = where.h * where.scale
        const isPicked = pickedBoard === where.file
        const inUse = using(where.file)
        return (
          <Fragment key={where.file}>
            {!pageBoard && (
              <button
                type="button"
                data-canvas-tools
                onClick={() => onSend && setPicked({ file: where.file, at: [board.w - 16, 16] })}
                className={cn('absolute truncate text-left text-xs leading-4 text-muted-foreground hover:text-foreground', picked?.file === where.file && !picked.element && 'text-info')}
                style={{ left: where.left, top: titleTop(where, placed), maxWidth: Math.max(width, 96) }}
              >
                {board.title}
                {isPicked && <span className="ml-1.5 font-medium text-success">Picked</span>}
                {inUse ? (
                  <span data-use-hint className="ml-1.5 text-faint-foreground">
                    · In use: Esc to leave
                  </span>
                ) : (
                  resting === where.file &&
                  !drawing &&
                  tool !== 'sticky' && (
                    <span data-use-hint className="ml-1.5 text-faint-foreground">
                      · Double-click to use it
                    </span>
                  )
                )}
              </button>
            )}
            <div
              data-board-cover={where.file}
              aria-hidden
              onPointerEnter={() => rest(where.file)}
              onPointerLeave={() => rest(null)}
              onDoubleClick={() => {
                rest(null)
                setEntered(where.file)
              }}
              onPointerDown={onCoverDown(where.file)}
              onPointerMove={onCoverMove(where.file)}
              onPointerUp={onCoverUp}
              className={cn(
                'absolute ring-1 ring-hairline',
                isPicked && 'ring-2 ring-success',
                where.file === writing && 'ring-2 ring-info',
                picked?.file === where.file && !picked.element && 'ring-2 ring-info',
                inUse && 'pointer-events-none ring-2 ring-primary',
                drawing && 'cursor-crosshair',
                tool === 'sticky' && 'cursor-copy',
              )}
              style={{ left: where.left, top: where.top, width, height }}
            />
          </Fragment>
        )
      })}
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
        {placed.map(marksOver)}
      </svg>
      {hover && !(picked?.element && picked.file === hover.file && picked.element.selector === hover.element.selector) && outline(hover.file, hover.element, 'hover')}
      {picked?.element && outline(picked.file, picked.element, 'picked')}
      {comments.map(comment => {
        const where = whereOf(comment.board)
        if (!where) return null
        const [x, y] = toScreen(where, comment.at)
        if (pageBoard && (y < where.top - 8 || y > where.top + where.h)) return null
        return (
          <Pin
            key={comment.id}
            comment={comment}
            design={design}
            people={people}
            at={[x, y]}
            index={comments.indexOf(comment) + 1}
            focused={comment.id === focused}
            onClick={() => onFocus?.(comment.id === focused ? undefined : comment.id)}
            onPointed={pointed => setPinLit(was => (pointed ? comment.id : was === comment.id ? undefined : was))}
          />
        )
      })}
      {/* While it pans, nothing under the pointer is a frame's: the drag goes on over every board. */}
      {panning && <div data-pan-cover className="absolute inset-0" />}
      {draft && (
        <AskCard
          key={`${draft.kind}:${draft.file ?? ''}`}
          kind={draft.kind}
          element={draft.element}
          boardTitle={draft.file === undefined ? undefined : (boardOf(draft.file)?.title ?? draft.file)}
          state={draft.file === undefined ? undefined : (live[draft.file] ?? states[draft.file])}
          marks={draft.file !== undefined && pending?.file === draft.file ? pending.marks : []}
          reach={reach}
          style={cardAt(draft.file, draft.at)}
          onSend={send}
          onClose={() => setDraft(null)}
        />
      )}
      {hint !== null && (
        <p role="status" className="absolute bottom-18 left-1/2 max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-md bg-foreground px-3 py-1.5 text-xs text-background shadow-md">
          {hint}
        </p>
      )}
      {pageBoard && design.boards.length > 1 && (
        <div data-canvas-tools className="absolute top-2 right-2 flex gap-0.5 rounded-lg bg-card p-0.5 text-xs shadow-sm ring-1 ring-hairline">
          {design.boards.map(board => (
            <button key={board.file} type="button" aria-pressed={board.file === pageBoard.file} onClick={() => setPageFile(board.file)} className={cn('rounded-md px-2 py-1', board.file === pageBoard.file && 'bg-accent font-medium')}>
              {board.title}
            </button>
          ))}
        </div>
      )}
      {(view || pageBoard) &&
        (onSend ? (
          <Toolbar tool={tool} onTool={setTool} colour={colour} onColour={setColour} onAsk={ask} compact={compact} pageView={pageBoard !== undefined} zoom={zoom || undefined} />
        ) : (
          zoom && (
            <div data-canvas-tools className="absolute bottom-4 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline">
              {zoom}
            </div>
          )
        ))}
    </div>
  )
}

/** A comment's pin: numbered while owed an answer, a tick once answered, a note's yellow; its card on hover. */
function Pin({
  comment,
  design,
  people,
  at,
  index,
  focused,
  onClick,
  onPointed,
}: {
  comment: Comment
  design: Design
  people: People
  at: Point
  index: number
  focused: boolean
  onClick: () => void
  /** The pointer came onto the pin, or left it. */
  onPointed: (pointed: boolean) => void
}) {
  const tone = comment.kind === 'note' ? 'bg-amber-300 text-amber-950' : owed(comment) ? 'bg-warning text-white' : 'bg-foreground text-background'
  return (
    <HoverCard>
      <HoverCardTrigger
        render={
          <button
            type="button"
            data-canvas-tools
            data-pin={comment.id}
            data-owed={owed(comment)}
            aria-label={`Comment ${index}: ${comment.text.slice(0, 60)}`}
            onClick={onClick}
            onPointerEnter={() => onPointed(true)}
            onPointerLeave={() => onPointed(false)}
            className={cn('absolute flex size-6 -translate-y-full items-center justify-center rounded-[12px_12px_12px_3px] text-[11px] font-semibold shadow-md ring-2 ring-background', tone, focused && 'scale-110 ring-info')}
            style={{ left: at[0], top: at[1] }}
          />
        }
      >
        {comment.kind === 'note' ? '✎' : owed(comment) ? index : '✓'}
      </HoverCardTrigger>
      <HoverCardContent side="right" align="start" sideOffset={10} className="p-0">
        <CommentHover comment={comment} design={design} people={people} />
      </HoverCardContent>
    </HoverCard>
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
