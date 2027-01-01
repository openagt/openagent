import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Download, Maximize2, Minus, Play, Plus, Sparkles, Square } from 'lucide-react'
import { Button, ContextMenu, ContextMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, FocusHome, HoverCard, HoverCardContent, HoverCardTrigger, Tooltip, TooltipContent, TooltipTrigger, cn, typedInto, useModuleHost } from '@openagt/ui/module'
import type { BoardSays, Hand, PickedElement, Rect } from '../src/bridge.js'
import { boundsOf, pickedOption, type Board, type Design } from '../src/design.js'
import type { HandEdit, HandTarget } from '../src/hand.js'
import type { NewComment } from '../src/server.js'
import { asksOf, bends, MARK_COLOUR, marksSvg, owed, SHAPE_KINDS, type Comment, type DashStyle, type Mark, type SeenComment, type ShapeKind } from '../src/thread.js'
import { AloneBar } from './AloneBar.js'
import type { FirstBoard as FirstBoardKind } from '../src/sizes.js'
import { FirstBoard } from './FirstBoard.js'
import { CommentBox, type Reach } from './CommentBox.js'
import { BoardFrame, type BoardLink, type OwnEdits } from './BoardFrame.js'
import { BoardBox } from './BoardSkeleton.js'
import { CommentRow } from './Comments.js'
import { WriterMark } from './CommentBox.js'
import { Landed } from './Landed.js'
import { Thread, type ThreadPresses } from './Thread.js'
import { useLanded } from './lib/asks.js'
import { Dots, GROUND } from './Dots.js'
import { barHalf, ElementBar } from './ElementBar.js'
import { HAND_PANEL_WIDTH, HandPanel } from './HandPanel.js'
import { bendOf, besideBox, boardAt, pinGroups, drawsWith, marksBounds, movedMark, penTo, pinAt, pointBox, shapeOf, TITLE_H, titleTop, toBoard, toScreen, toWindow, TOOL_KEYS, type Box, type MarkPart, type Placed, type Point, type Tool } from './lib/annotate.js'
import { AskBar } from './AskBar.js'
import { designAsks } from './lib/asks.js'
import { BoardLinksContext, useBoardLinks } from './lib/boardlinks.js'
import { type BoardActs } from './lib/boards.js'
import { workerNamed, type AskWork } from './lib/reach.js'
import { boardHtml } from './lib/client.js'
import { changedBetween } from './lib/css.js'
import { useDrawings, type Drawing, type Drawings } from './lib/drawings.js'
import { useHistory } from './lib/history.js'
import { DrawingBar, SelectionBar, ToolOptions, WIDTH, type Look } from './MarkBars.js'
import type { Sent } from './lib/comments.js'
import { showsIn, useNewBoards, wayTo } from './lib/newboards.js'
import { NewBoardsPill, PILL } from './NewBoards.js'
import { NO_PEOPLE, pictureOf, type People } from './lib/people.js'
import { boardPng, copyPng, download, pngName } from './lib/picture.js'
import { ALONE_BAR_H, filledPlace, fillsByItself, type Playing } from './lib/play.js'
import { designPath } from './lib/route.js'
import { withBoardView, withStates, type AloneSize, type BoardView } from './lib/states.js'
import { Toolbar } from './Toolbar.js'
import { Unwritten } from './Unwritten.js'
import { AgentCursor, LiveCursor } from './LivePeople.js'
import type { DesignRoom, Pointer } from './lib/live.js'
import { DELETE_KEY, withMod, withShift } from './lib/keys.js'
import { FIT_PADDING, fitView, MAX_SCALE, panBy, percent, wheelAsk, zoomAt, ZOOM_STEP, type View } from './lib/viewport.js'

// A design's boards on a dotted canvas, panned and zoomed as a design tool's: a drag pans, the
// wheel pans (a mouse's or a trackpad's two fingers), a pinch or Ctrl/Cmd + the wheel zooms at the cursor, and the foot's − / %
// / + / Fit zoom at the middle. Each board's title stands above it, and the option picked has a
// green ring. A board the design lists and nobody wrote yet is a grey board in its place, at once
// (`Unwritten`): "Writing <title>…" while the design's session works. One written, its page on its
// way, is a light skeleton until its frame has loaded (`BoardSkeleton`). A board that comes while the canvas is open (the agent adds one) and stands out of
// the view the person chose is said at the top, "→ 1 new", which goes to it (`NewBoards`). A board is a frame, which takes every wheel and pointer event over it: a clear
// cover lies over each board, so the canvas gets them, and a double click lifts a board's cover, to
// use the board itself, until Escape or a click beside it.
//
// One board is shown alone, as claude.ai's canvas shows one: from the icon over a board the pointer
// is on, or its right-click menu. A bar at the top has the way back to all boards, the other
// boards, and Fit (all of the board in view) or Fill (as wide as the view, scrolled within). A
// design of page boards is always shown so, one page at a time. A board's right-click menu also
// copies a link that opens it alone, and copies or downloads its picture, which the server draws.
// ⇧1 fits all boards, ⇧0 goes to 100%, ⇧2 zooms to the board selected. The board alone and the
// board selected are told to the page (`onView`), which keeps them in its address.
//
// The boards are played, as a prototype is clicked through (`lib/play.ts`): from the ▷ over a board
// the pointer is on, or the alone bar's Play. The board alone is then the page itself: a press is
// its own, a link to another board shows that one, the bar's title following; Restart goes back to
// the board played first, Escape leaves. Nothing is picked or drawn meanwhile, no pin or drawing
// is over the board, and the toolbar is Ask the agent alone.
//
// Select also edits a board by hand, as claude.ai's canvas does (where the page is given `onHand`):
// the pointer outlines the innermost thing under it, and a click picks that very thing; a double
// click on words has them typed over in the board itself at once, its cover lifted until Enter or
// Escape. ⇧Enter picks what holds the element picked, Enter types over its words. The element
// picked has a small bar over it (`ElementBar`): its words' style, size, bold, colour, align, a
// link's address, the bubble, and Properties, which opens its panel (`HandPanel`): the layers that
// hold it, all of its look, and its own CSS; the panel stays open for the next element picked,
// until closed. A drag of the element moves it among its siblings, a line showing where it would go. The
// board makes each change itself, at once; the server writes it into the board's file, which the
// agent writes too, and this page does not draw the board again for it (`BoardFrame`'s `own`). A
// double click no longer hands the board over then: its menu does, and Play has it used alone.
//
// The foot's tools mark the boards up, as claude.ai's canvas does: Select picks an element of a
// board (the board says which, through its bridge) or, by its title, the whole board; the pen and
// the shapes draw on a board, in its own pixels, in the colour, width and line of the bar over the
// toolbar; a shape drawn, the tool is Select again. What is drawn is the design's live room's
// (`lib/drawings.ts`): everyone on the design sees it, while it is drawn or changed, and it stays
// until deleted. What was just drawn or picked stays selected, a small bar over it: a drawing's
// colour, width, line and delete, and the bubble, which opens a comment box beside it. A drawing
// selected is dragged to move it, a line's ends and bend by their handles; ⌘Z and ⇧⌘Z undo and redo
// this page's own changes. The box asks the agent (the session that made the design) unless "Ask
// the agent" is unchecked: then it is a note for people. What this page drew on the board and sent
// with no comment yet goes with the next one there. A sticky note is written where it is pressed.
// The comment tool comments in one move: a click on a board opens the box beside the element under
// it, a drag draws with the pen's look and opens the box beside what was drawn, which is taken back
// if the box is closed unsent. Each comment is a pin on its board, its card on hover; its marks are
// drawn while it is open or pointed at. The pins drawn are the ones the page lists (`pins`): unsaid,
// the threads not resolved. An ask of the whole design (the foot's bar, nothing pointed at) has no
// pin: it is about no place, and its thread opens at the canvas's top right. A comment opened from beside the canvas (the page's list of comments, its
// asks, a link) is gone to: the canvas moves to its pin, zooming in if its board is too small to read,
// and its thread opens beside it, clear of the page's panel (`aside`).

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

/** How tall a selection's bar is, on the screen. */
const BAR_H = 40

/** Pins nearer than this on the screen are drawn as one, with how many. */
const PIN_GAP = 22

/** A board drawn smaller than this is too small to read what a comment is about: a comment opened from beside the canvas zooms in to it. */
const READ_SCALE = 0.5

/** How far a press may move and still be a click, not a drag. */
const CLICK_SLOP = 3

/** Narrower than this, the foot's Ask the agent is its mark alone, and a page has less room around it. */
const NARROW = 560

/** The room around a board shown alone: beside it, over it for its bar's strip and a little more, and under it for the foot. */
const PAGE_ROOM = { wide: 24, narrow: 8, top: ALONE_BAR_H + 16, foot: 64 }

/** What is picked: an element of a board, or the whole board, and where it was pressed. */
interface Picked {
  file: string
  element?: PickedElement
  /** What editing the element by hand needs of it; none for one that is not edited (a screen, what the board's script cannot place). */
  hand?: Hand
  at: Point
}

/** An edit by hand written into a board's file: the file's mark before and then, or why it was not written. */
export type HandWritten = { ok: true; stamp: string; was: string } | { ok: false; error: string }

/** A comment being written: about what, where its pin goes and its box opens beside. A note may be on no board, on the canvas beside them. */
interface Draft {
  /** Whether "Ask the agent" starts checked. */
  ask: boolean
  /** The board, by its file; none for a note on the canvas, `at` then in the canvas's own pixels. */
  file?: string
  element?: PickedElement
  /** Where its pin goes, if not by what is drawn. */
  at: Point
  /** The drawing the comment tool drew for it, by its id: taken back if the box is closed unsent. */
  drawn?: string
}

/** What is being drawn: on a board, by its file, or (none) on the canvas. */
interface Stroke {
  file: string | undefined
  mark: Mark
}

/** A drawing being dragged: which, what of it, from where, and the change to write next. */
interface Moving {
  id: string
  /** The board the drawing is on; none on the canvas. */
  file: string | undefined
  part: MarkPart
  pointerId: number
  from: Point
  mark: Mark
  /** Written once already: the next write goes on from it, one step of undo. */
  written: boolean
  next?: Mark
}

/** How long after the agent was last seen at work a board it wrote is still followed: the read that says it ended may bring its last board too. */
const FOLLOW_AFTER_MS = 10_000

/** How long the pointer rests on a board before its title says it can be used. */
const USE_HINT_MS = 600

/** How long an element's CSS rests, set from its panel, before it is written into the board's file. */
const STYLE_REST_MS = 300

/** Whether a point is in a box, both in a board's pixels. */
const within = (box: Rect, [x, y]: Point): boolean => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h

export function DesignCanvas({
  design,
  written,
  at,
  writing,
  fitKey,
  comments = [],
  read = false,
  onReply,
  presses,
  pins,
  people = NO_PEOPLE,
  focused,
  lit,
  onFocus,
  aside = 0,
  states = {},
  onState,
  onSend,
  onHand,
  onBoards,
  onFirstBoard,
  work,
  reach,
  room,
  start,
  goTo,
  followed,
  onView,
  className,
}: {
  design: Design
  /** The boards written so far, each with its file's mark. */
  written: Readonly<Record<string, string>>
  at: CanvasAt
  /** The board its session is writing now, by its file: ringed. None: its session is not at work, and a board not written yet says so, not that it is being written. */
  writing?: string | undefined
  /** The canvas fits its boards again when this changes (another design shown). */
  fitKey: string
  comments?: readonly SeenComment[]
  /** The comments are this OpenAgent's answer of now: an answer that comes from now on is said at the canvas's foot. */
  read?: boolean
  /** Reply in a thread, by its comment's id; without it, a thread opened is read only. */
  onReply?: (id: string, text: string) => Promise<Sent>
  /** What is done with a thread beside replying in it, by its comment's id. */
  presses?: (id: string) => ThreadPresses
  /** The comments whose pins are drawn, by their ids; unsaid, the ones not resolved. The open one's always is. */
  pins?: readonly string[] | undefined
  /** Who wrote in the comments, and the sessions they went to: their pins' cards name them. */
  people?: People
  /** The comment open, by its id: its marks are drawn clearly, its pin ringed. */
  focused?: string | undefined
  /** The comment pointed at beside the canvas (its card in the comments panel): its marks drawn clearly. */
  lit?: string | undefined
  onFocus?: (id: string | undefined) => void
  /** How much of the canvas's width a panel of the page covers, at its right (the list of comments, the asks): a thread opens clear of it. */
  aside?: number
  /** The state each board starts in, by its file: a link's, or the open comment's. */
  states?: Readonly<Record<string, string>>
  /** A board said its state. */
  onState?: (file: string, state: string) => void
  /** Send an ask or a note; without it, the canvas is looked at only. */
  onSend?: (comment: Omit<NewComment, 'folder'>) => Promise<Sent>
  /** Write an edit made in a board by hand into the board's file; without it, Select picks and nothing is edited. */
  onHand?: (file: string, element: HandTarget, edit: HandEdit) => Promise<HandWritten>
  /** Rename, copy and delete a board, from its menu; without it, the menu has none of them. */
  onBoards?: BoardActs
  /** Add a blank first board of the size picked, to a design with none yet; without it, an empty design shows nothing to pick. */
  onFirstBoard?: (kind: FirstBoardKind) => Promise<{ ok: true } | { ok: false; error: string }>
  /** The session an ask goes to, and what sending does to it. */
  reach?: Reach
  /** The agent is at work on the design's asks now: "Thinking…" over the toolbar, with Stop, and "Working…" in the threads that wait. */
  work?: AskWork | undefined
  /** The design's live room: the others' cursors are drawn, and this page's pointer said. */
  room?: DesignRoom | undefined
  /** The board the canvas starts on, as a link says: one alone, or one selected. Read once. */
  start?: BoardView | undefined
  /** A board to go to, named outside the canvas (an answer in the page's list of asks): each new `n` goes there. */
  goTo?: { file: string; n: number } | undefined
  /** The agent at work on the design now, by its name: the view follows the boards it changes, until the person moves it or presses Stop. */
  followed?: string | undefined
  /** The board shown alone, or the one selected, changed: what the page keeps in its address. */
  onView?: (view: BoardView) => void
  className?: string
}) {
  const host = useModuleHost()
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setViewState] = useState<View | null>(null)
  // The person moved the canvas: it no longer fits itself to boards that come or move.
  const moved = useRef(false)
  const viewRef = useRef<View | null>(null)
  viewRef.current = view
  const setView = (next: View) => {
    moved.current = true
    setFollowing(false)
    setViewState(next)
  }
  // The view follows the agent while it works, from each time it starts: the person moving the view, or Stop, ends it.
  const [following, setFollowing] = useState(true)
  useEffect(() => {
    if (followed !== undefined) setFollowing(true)
  }, [followed !== undefined])
  const [panning, setPanning] = useState(false)
  const [entered, setEntered] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [colour, setColour] = useState<string>(MARK_COLOUR)
  // The width the pen and the shapes draw with, in pixels on the screen.
  const [width, setWidth] = useState<number>(WIDTH)
  const [dash, setDash] = useState<DashStyle | undefined>(undefined)
  const [lastShape, setLastShape] = useState<ShapeKind>('box')
  const chooseTool = (next: Tool) => {
    if ((SHAPE_KINDS as readonly string[]).includes(next)) setLastShape(next as ShapeKind)
    setTool(next)
  }
  // What the pointer is on, in a board; `control`: a control of the board's own, which a click presses.
  const [hover, setHover] = useState<{ file: string; element: PickedElement; control?: true } | null>(null)
  const [picked, setPicked] = useState<Picked | null>(() => {
    const selected = design.boards.find(board => board.file === start?.selected)
    return selected ? { file: selected.file, at: [selected.w - 16, 16] } : null
  })
  const pickedNow = useRef(picked)
  pickedNow.current = picked
  // Editing a board by hand. The board whose words are being typed over, its cover lifted for it;
  // each board's file as this page's own edits left it, which its frame shows already; how often a
  // board was drawn again after an edit refused; and where the element being dragged would go
  // among its siblings.
  const [typing, setTyping] = useState<string | null>(null)
  // The panel of the picked element's look is open: opened from its bar, it stays open until closed.
  const [panelOpen, setPanelOpen] = useState(false)
  const [owns, setOwns] = useState<Readonly<Record<string, OwnEdits>>>({})
  const ownsNow = useRef(owns)
  const writtenNow = useRef(written)
  writtenNow.current = written
  const [redraws, setRedraws] = useState<Readonly<Record<string, number>>>({})
  const [placing, setPlacing] = useState<{ file: string; line: Rect | null } | null>(null)
  // What is drawn on the boards, the room's, and the drawing selected.
  // All this page did, in the order done: ⌘Z takes back the last of it, a drawing or an edit by hand alike.
  const history = useHistory()
  const drawingsNow = useRef<Drawings | undefined>(undefined)
  const drawings = useDrawings(room?.doc, room?.login, () => history.did({ undo: () => drawingsNow.current?.undo(), redo: () => drawingsNow.current?.redo() }))
  drawingsNow.current = drawings
  const [selectedMark, setSelectedMark] = useState<string | null>(null)
  // What is being drawn, on a board or (no file) on the canvas: as the page draws it, and as it is
  // by the last move of the pointer, which come faster than the page is drawn again.
  const [stroke, setStrokeDrawn] = useState<Stroke | null>(null)
  const strokeNow = useRef<Stroke | null>(null)
  const setStroke = (next: Stroke | null) => {
    strokeNow.current = next
    setStrokeDrawn(next)
  }
  const [draft, setDraft] = useState<Draft | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  // The toolbar's Ask the agent opened its bar; and the bar's pointer button: the next element picked on a board is what the ask is about.
  const [askOpen, setAskOpen] = useState(false)
  const [pointing, setPointing] = useState(false)
  // What was typed in the ask bar, and in each comment's thread, and not sent.
  const [unsent] = useState(() => new Map<string, string>())
  const closeAsk = () => {
    setAskOpen(false)
    setPointing(false)
  }
  const [scrolls, setScrolls] = useState<Record<string, Point>>({})
  const [live, setLive] = useState<Record<string, string>>({})
  // The board shown alone, by its file; how it is sized, when not the way its kind is by itself; and how far a board wider than tall is moved up.
  const [aloneFile, setAloneFile] = useState<string | undefined>(start?.board)
  const [aloneSize, setAloneSize] = useState<AloneSize | undefined>(start?.size)
  const [alonePan, setAlonePan] = useState(0)
  // The boards are played: the board alone is used as the page itself, a link going to its board.
  const [playing, setPlaying] = useState<Playing | undefined>(() => (start?.play && start.board !== undefined ? { first: start.board, from: 'alone' } : undefined))
  const played = playing !== undefined
  // How big each board's page says it is: a page board's picture is as tall as its page.
  const [pageSizes, setPageSizes] = useState<Record<string, { w: number; h: number }>>({})
  // The board the pointer is on: its icons show.
  const [over, setOver] = useState<string | null>(null)
  // The board the pointer rests on, once it has a moment: its title says it can be used.
  const [resting, setResting] = useState<string | null>(null)
  const restTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The comment whose pin is pointed at: its marks drawn clearly.
  const [pinLit, setPinLit] = useState<string | undefined>(undefined)
  const links = useRef(new Map<string, BoardLink>())
  // The answers that came while the canvas is open, said at its foot.
  const { landed, dismiss } = useLanded(comments, read)
  const focusedComment = focused !== undefined ? comments.find(comment => comment.id === focused) : undefined
  const compact = size.w > 0 && size.w < NARROW

  // A design whose every board is a page is shown as a page, one board at a time: it has no canvas to go back to.
  const pages = design.boards.length > 0 && design.boards.every(board => board.page)
  const pageBoard = design.boards.find(board => board.file === aloneFile) ?? (pages ? design.boards[0]! : undefined)
  // A page fills the view, as wide as it is, and so does a tall desktop screen; any other board fits in it, all of it seen.
  const sizedByItself: AloneSize = pageBoard && fillsByItself(pageBoard) ? 'fill' : 'fit'
  const sized: AloneSize = aloneSize ?? sizedByItself
  const sizeAlone = (to: AloneSize) => {
    // The way its kind is by itself is not said: the link stays short.
    setAloneSize(to === sizedByItself ? undefined : to)
    setAlonePan(0)
  }
  /** Show one board alone, or all of them again. */
  const showAlone = (file: string | undefined) => {
    setAloneFile(file)
    setAloneSize(undefined)
    setAlonePan(0)
    setEntered(null)
    setDraft(null)
    setHover(null)
    if (file !== undefined) setPicked(null)
    else setPlaying(undefined)
  }
  /** Play the boards from one: it is shown alone, and every press on it is its own. Started on the canvas, leaving goes back there. */
  const play = (file: string, from: Playing['from']) => {
    if (from === 'canvas') showAlone(file)
    setPlaying({ first: file, from })
    setPicked(null)
    setSelectedMark(null)
    setHover(null)
    setTool('select')
  }
  /** Leave Play, back where it was started: all the boards, or the board alone. */
  const leavePlay = () => (playing?.from === 'canvas' && !pages ? showAlone(undefined) : setPlaying(undefined))
  /** Play again from the board played first, drawn anew: as it starts. */
  const restart = () => {
    if (!playing) return
    setAloneFile(playing.first)
    setAlonePan(0)
    setRedraws(was => ({ ...was, [playing.first]: (was[playing.first] ?? 0) + 1 }))
  }
  const bounds = boundsOf(design.boards)
  const boundsKey = `${bounds.x}:${bounds.y}:${bounds.w}:${bounds.h}`
  // The boards that came while the canvas is open (`lib/newboards.ts`): those out of the view are
  // said in a pill that goes to them; one that shows was seen.
  const arrivals = useNewBoards(design.boards, fitKey)
  const arrived = view && !pageBoard && size.w > 0 ? design.boards.filter(board => arrivals.fresh.includes(board.file)) : []
  const arrivedAway = arrived.filter(board => !showsIn(board, view!, size.w, size.h))
  const arrivedShown = arrived.filter(board => !arrivedAway.includes(board)).map(board => board.file).join('/')
  useEffect(() => {
    if (arrivedShown !== '') arrivals.seen(arrivedShown.split('/'))
    // `arrivals.seen` is the same for the canvas's life in all that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivedShown])
  const pickedBoard = pickedOption(design)?.board

  useLayoutEffect(() => {
    const element = box.current
    // A page with no layout (a test's) has no size to watch.
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => entry && setSize({ w: entry.contentRect.width, h: entry.contentRect.height }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // How much of the canvas's foot the stack over the toolbar takes ("Thinking…", what landed, the
  // ask bar): a thread open stays clear of it.
  const [foot, setFoot] = useState(0)
  const footObserver = useRef<ResizeObserver | null>(null)
  const footRef = useCallback((element: HTMLDivElement | null) => {
    footObserver.current?.disconnect()
    footObserver.current = null
    if (!element) return setFoot(0)
    const measure = () => setFoot(element.offsetHeight + Number.parseFloat(getComputedStyle(element).bottom || '0'))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    footObserver.current = new ResizeObserver(measure)
    footObserver.current.observe(element)
  }, [])

  // Another design shown: nothing of the last one stays picked. Not as the canvas starts, on what its link picked.
  const shownFor = useRef(fitKey)
  useEffect(() => {
    if (shownFor.current === fitKey) return
    shownFor.current = fitKey
    moved.current = false
    setEntered(null)
    setPicked(null)
    setSelectedMark(null)
    setDraft(null)
    setAloneFile(undefined)
    setAloneSize(undefined)
    setPlaying(undefined)
  }, [fitKey])
  // The board alone and the board selected, told to the page as they change.
  // A design of pages opens on its first page, as wide as the view: only another page, or another size, is said.
  const saidBoard = aloneFile !== undefined || aloneSize !== undefined || played ? pageBoard?.file : undefined
  const selectedBoard = picked && !picked.element ? picked.file : undefined
  const viewed = useRef(onView)
  viewed.current = onView
  useEffect(() => {
    viewed.current?.({
      ...(saidBoard !== undefined ? { board: saidBoard } : {}),
      ...(saidBoard !== undefined && aloneSize !== undefined ? { size: aloneSize } : {}),
      ...(saidBoard !== undefined && played ? { play: true as const } : {}),
      ...(saidBoard === undefined && selectedBoard !== undefined ? { selected: selectedBoard } : {}),
    })
  }, [saidBoard, aloneSize, selectedBoard, played])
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
      const inside = { w: Math.max(1, size.w - 2 * room), h: Math.max(1, size.h - PAGE_ROOM.top - PAGE_ROOM.foot) }
      // Played, a board that fills has all of the view's width, down to its foot.
      if (played && sized === 'fill') return [filledPlace(pageBoard, size, scroll)]
      // A page that fills is as wide as the view, at its own scale, scrolled within.
      if (pageBoard.page && sized === 'fill') return [{ file: pageBoard.file, left: room, top: PAGE_ROOM.top, w: inside.w, h: inside.h, scale: 1, scrollX: scroll[0], scrollY: scroll[1] }]
      // Else the board at its own size, scaled: to the view's width, or so all of it is seen, never bigger than it is.
      const scale = sized === 'fill' ? inside.w / pageBoard.w : Math.min(1, inside.w / pageBoard.w, inside.h / pageBoard.h)
      return [{ file: pageBoard.file, left: (size.w - pageBoard.w * scale) / 2, top: PAGE_ROOM.top + alonePan, w: pageBoard.w, h: pageBoard.h, scale, scrollX: scroll[0], scrollY: scroll[1] }]
    }
    if (!view) return []
    return design.boards.map(board => ({ file: board.file, left: board.x * view.scale + view.x, top: board.y * view.scale + view.y, w: board.w, h: board.h, scale: view.scale, scrollX: 0, scrollY: 0 }))
  }, [pageBoard, sized, played, alonePan, compact, scrolls, size.w, size.h, view, design.boards])
  /** How far a board alone reaches under the view: what the wheel moves it up by, when it fills the view's width and is taller than it. */
  const aloneUnder = pageBoard && placed[0] ? Math.max(0, placed[0].h * placed[0].scale - (size.h - PAGE_ROOM.top - PAGE_ROOM.foot)) : 0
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
  const pageRef = useRef<{ file: string; under: number } | undefined>(undefined)
  pageRef.current = pageBoard ? { file: pageBoard.file, under: (pageBoard.page || played) && sized === 'fill' ? 0 : aloneUnder } : undefined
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
        event.preventDefault()
        // A board taller than the view moves up and down in it; else its page scrolls under its cover as it would bare.
        if (page.under > 0) setAlonePan(was => Math.min(0, Math.max(-page.under, was - event.deltaY)))
        else links.current.get(page.file)?.scrollBy(event.deltaX, event.deltaY)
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

  // The tools' keys, Escape, and the undo and redo of this page's drawing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typedInto(event.target)) return
      if (event.key === 'Escape') {
        if (draft) closeDraft()
        // The bar's pointing first, then the bar.
        else if (pointing) setPointing(false)
        else if (askOpen) closeAsk()
        else if (focused !== undefined) onFocus?.(undefined)
        else if (entered) setEntered(null)
        else if (selectedMark !== null || picked) {
          setSelectedMark(null)
          setPicked(null)
        } else if (tool !== 'select') setTool('select')
        else if (played) leavePlay()
        else if (aloneFile !== undefined && !pages) showAlone(undefined)
        return
      }
      // ⇧1 fits all boards, ⇧0 goes to 100%, ⇧2 zooms to the board selected: by the key's place, whatever its layout types with Shift.
      if (event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && /^Digit[012]$/.test(event.code)) {
        if (pageBoard || !view) return
        event.preventDefault()
        if (event.code === 'Digit1') fitAll()
        else if (event.code === 'Digit0') middle(1 / view.scale)
        else zoomToSelected()
        return
      }
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && (key === 'z' || key === 'y') && (onSend || onHand)) {
        event.preventDefault()
        if (event.shiftKey || key === 'y') history.redo()
        else history.undo()
        return
      }
      // ⇧Enter picks what holds the element picked; Enter types over its words.
      if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey && picked?.hand && onHand) {
        event.preventDefault()
        if (event.shiftKey) {
          if (picked.hand.path.length > 1) void pickPath(picked.file, picked.hand.path.slice(0, -1))
        } else typeOver(picked.file, picked.hand)
        return
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedMark !== null) {
        event.preventDefault()
        removeMark(selectedMark)
        return
      }
      // A whole board selected, by its title: F2 renames it, ⌘D makes a copy of it, Delete deletes it.
      if (onBoards && picked && !picked.element && boardOf(picked.file)) {
        const copies = key === 'd' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
        const deletes = (event.key === 'Delete' || event.key === 'Backspace') && !event.metaKey && !event.ctrlKey && !event.altKey
        if (copies || deletes || event.key === 'F2') {
          event.preventDefault()
          if (copies) duplicateBoard(picked.file)
          else if (deletes) deleteBoard(picked.file)
          else setRenaming(picked.file)
          return
        }
      }
      // Played, no tool is picked: a press is the board's own.
      if (event.metaKey || event.ctrlKey || event.altKey || !onSend || played) return
      const keyed = TOOL_KEYS[key]
      if (keyed) chooseTool(keyed)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, entered, drawings, selectedMark, picked, focused, onFocus, onSend, tool, aloneFile, playing, pages, pageBoard, view, size.w, size.h, boundsKey, askOpen, pointing])

  // A thread opened, its pin out of the way, the canvas moves to it: the pin left of the middle of
  // what a panel of the page leaves, the thread beside it. Opened from beside the canvas (the list of
  // comments, the asks, a link), not by its own pin, its board too small to read, the canvas zooms in on the pin first.
  const pannedTo = useRef<string | undefined>(undefined)
  const ownPin = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (focused === undefined) pannedTo.current = undefined
    // An ask of the whole design has no pin to go to.
    if (focused === undefined || pannedTo.current === focused || !view || pageBoard || !focusedComment || focusedComment.whole) return
    const where = whereOf(focusedComment.board)
    if (!where) return
    pannedTo.current = focused
    const [x, y] = toScreen(where, focusedComment.at)
    const free = size.w - aside
    const seen = x >= 24 && x <= free - 360 && y >= 40 && y <= size.h - 240
    const near = ownPin.current !== focused && view.scale < READ_SCALE ? zoomAt(view, x, y, READ_SCALE / view.scale) : view
    if (!seen || near !== view) setView(seen ? near : panBy(near, Math.round(Math.min(free * 0.4, free - 360) - x), Math.round(size.h * 0.3 - y)))
    // `view` is read as it is when a thread opens (once the canvas has one), not followed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, focusedComment, size.w, size.h, aside, view === null])

  useEffect(() => {
    if (hint === null) return
    // Long enough to read: a refusal says why in a sentence or two.
    const gone = setTimeout(() => setHint(null), Math.max(3_000, hint.length * 60))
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
    if (cover === undefined && event.button === 0 && drawsWith(tool) && onSend && canvas) {
      // The pen or a shape beside the boards: it draws on the canvas, in the canvas's pixels.
      event.currentTarget.setPointerCapture(event.pointerId)
      startStroke(undefined, toBoard(canvas, local(event)))
      return
    }
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: view, dragged: false, ...(cover !== undefined ? { cover } : {}) }
  }
  /** Where a point of the canvas's box is, as the others draw it: on the board under it, else on the canvas; none on a page beside its board. */
  const pointerAt = (point: Point): Pointer | null => {
    const on = boardAt(placed, point)
    if (on) return { file: on.file, at: toBoard(on, point) }
    return canvas ? { at: toBoard(canvas, point) } : null
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (room) room.point(pointerAt(local(event)))
    if (moveTo(event)) return
    if (strokeNow.current && strokeNow.current.file === undefined && canvas) return drawTo(toBoard(canvas, local(event)))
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
    if (moving.current?.pointerId === event.pointerId) {
      cancelAnimationFrame(moveFrame.current ?? 0)
      moveFrame.current = undefined
      writeMove()
      moving.current = null
      return
    }
    // What is drawn ends where the pointer is let go; a press taken away (`pointercancel`) says no place.
    if (strokeNow.current && strokeNow.current.file === undefined) return endStroke(false, canvas && event.type === 'pointerup' ? toBoard(canvas, local(event)) : undefined)
    const press = drag.current
    if (!press || press.id !== event.pointerId) return
    drag.current = null
    setPanning(false)
    if (press.dragged) return
    // A click anywhere on the canvas closes the thread open.
    if (focused !== undefined && (press.cover === undefined || tool === 'select')) onFocus?.(undefined)
    if (press.cover !== undefined && tool === 'select') void pickAt(press.cover, local(event))
    else if (press.cover === undefined && (tool === 'sticky' || tool === 'comment') && onSend && canvas) {
      // A sticky note goes anywhere, and so does the comment tool's: beside the boards, it stands on the canvas, a note for people.
      const [x, y] = toBoard(canvas, local(event))
      const at: Point = [Math.round(x), Math.round(y)]
      setDraft({ ask: false, at })
    } else if (press.cover === undefined) {
      // A click beside the boards hands the canvas back, lets go of what was picked, and closes the comment open.
      setEntered(null)
      setPicked(null)
      setSelectedMark(null)
      if (focused !== undefined) onFocus?.(undefined)
    }
  }

  // A drawing selected is dragged by Select: all of it, or a line's end or bend by its handle. Each
  // frame's place is written to the room, so the others see it move; the drag is one step of undo.
  const moving = useRef<Moving | null>(null)
  const moveFrame = useRef<number | undefined>(undefined)
  useEffect(() => () => cancelAnimationFrame(moveFrame.current ?? 0), [])
  const writeMove = () => {
    const move = moving.current
    if (!move?.next) return
    drawings.change(move.id, move.next, move.written)
    move.written = true
    delete move.next
  }
  const startMove = (event: ReactPointerEvent<Element>, drawing: Drawing, part: MarkPart) => {
    const where = whereOf(drawing.file)
    if (!where || !onSend) return
    event.stopPropagation()
    box.current?.setPointerCapture?.(event.pointerId)
    moving.current = { id: drawing.id, file: drawing.file, part, pointerId: event.pointerId, from: toBoard(where, local(event)), mark: drawing.mark, written: false }
  }
  /** The drawing being dragged follows the pointer: whether one is. */
  const moveTo = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    const move = moving.current
    if (!move || move.pointerId !== event.pointerId) return false
    const where = whereOf(move.file)
    if (!where) return true
    const [x, y] = toBoard(where, local(event))
    const [dx, dy] = [x - move.from[0], y - move.from[1]]
    // A press that does not move is a click: what it selected stays where it is.
    if (!move.written && move.next === undefined && Math.hypot(dx, dy) * where.scale < CLICK_SLOP) return true
    move.next = movedMark(move.mark, move.part, dx, dy)
    moveFrame.current ??= requestAnimationFrame(() => {
      moveFrame.current = undefined
      writeMove()
    })
    return true
  }

  /**
   * Pick at a point of a board: the innermost thing there, as the board says it; a double click
   * (`edit`) on words lets them be typed over, in place, at once. A click on a control of the
   * board's own (its page marks it `data-control`) presses it instead, and picks nothing; a double
   * click picks it, and so does a click that points at what an ask is about.
   */
  const pickAt = async (file: string, point: Point, edit = false) => {
    const where = placedOf(file)
    if (!where) return
    const link = links.current.get(file)
    const press = !edit && !pointing
    const found = await link?.pickAt(...toWindow(where, point), edit ? 'edit' : press ? 'press' : undefined)
    // The board changed under what is picked: read as it is now.
    if (press && found?.control) return void refresh(file)
    setPicked({ file, ...(found ? { element: found.element, ...(found.hand ? { hand: found.hand } : {}) } : {}), at: toBoard(where, point) })
    setSelectedMark(null)
    setHint(null)
    if (found?.edit && found.hand) typeOver(file, found.hand, toWindow(where, point))
  }
  /** Have the words of an element picked typed over in its board, from the point double-clicked if there is one: its cover lifted meanwhile. */
  const typeOver = (file: string, of: Hand, at?: Point) => {
    if (!onHand || !of.words) return
    // Nothing under the pointer is asked of the board, or outlined, while it is typed in.
    asking.current++
    setHover(null)
    setTyping(file)
    links.current.get(file)?.typeWords(of.path, at)
  }
  /** Pick the element at a path of a board's, as it is now; none picked where there is none. */
  const pickPath = async (file: string, path: number[]) => {
    const now = await links.current.get(file)?.element(path)
    if (now) setPicked(was => ({ file, element: now.element, ...(now.hand ? { hand: now.hand } : {}), at: was?.file === file ? was.at : [now.element.rect.x, now.element.rect.y] }))
  }

  // An edit by hand is on the board already, as the board itself made it; here it is written into
  // the board's file, one edit after the other. One refused (the file has no such element: the
  // board's script drew it) is said, and the board drawn again as its file has it.
  const writes = useRef<Promise<void>>(Promise.resolve())
  const write = (file: string, of: Hand, edit: HandEdit) => {
    if (!onHand) return
    const own = (next: OwnEdits | undefined) => {
      const { [file]: _, ...rest } = ownsNow.current
      ownsNow.current = next ? { ...rest, [file]: next } : rest
      setOwns(ownsNow.current)
    }
    writes.current = writes.current.then(async () => {
      // The marks the file had under this page's edits so far, while the page reads one of them; else from the one it reads now.
      const seen = writtenNow.current[file]
      const before = ownsNow.current[file]
      const marks = before && seen !== undefined && before.marks.includes(seen) ? before.marks : seen !== undefined ? [seen] : []
      own({ writing: true, marks })
      const done = await onHand(file, { path: of.path, tag: of.tag, said: of.said }, edit).catch((err: unknown): HandWritten => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
      // Written over the file as this page has it, the frame shows the file already. Over another's
      // change the page had not read, it does not: the board is drawn again once read.
      if (done.ok) return own(done.was === marks[marks.length - 1] ? { writing: false, marks: [...marks, done.stamp] } : undefined)
      own(undefined)
      setRedraws(was => ({ ...was, [file]: (was[file] ?? 0) + 1 }))
      setPicked(was => (was?.file === file && was.element ? null : was))
      setHint(done.error)
    })
  }
  /** What is picked, as the board has it after an edit: its box, its words, its CSS. */
  const repick = (file: string, now: { element: PickedElement; hand?: Hand } | null | undefined) => now && setPicked(was => (was?.file === file && was.element ? { file, element: now.element, ...(now.hand ? { hand: now.hand } : {}), at: was.at } : was))
  /** What is picked, read again from its board: as the board draws it now, not as it was when picked. */
  const refresh = async (file: string) => {
    const was = pickedNow.current
    if (was?.file !== file || !was.hand) return
    const now = await links.current.get(file)?.element(was.hand.path)
    if (now?.hand && pickedNow.current?.file === file && pickedNow.current.hand?.path.join() === was.hand.path.join()) repick(file, now)
  }
  // An edit by hand is a step of the page's history. Taken back, the element is as it was before
  // it, on the board and in its file; done again, as it was after. Each way is one more edit by
  // hand: set on the board, then written, of the element as the board has it then.
  interface Turn {
    /** Where the element is before this turn. */
    at: number[]
    set: (link: BoardLink) => Promise<{ element: PickedElement; hand?: Hand } | null>
    edit: HandEdit
  }
  const turn = async (file: string, { at, set, edit }: Turn) => {
    // A look still waiting to be written is written first: the file is as the board is.
    writeStyle()
    const link = links.current.get(file)
    const was = await link?.element(at)
    if (!link || !was?.hand) return
    const now = await set(link)
    if (!now?.hand) return
    write(file, was.hand, edit)
    setPicked(shown => (shown?.file === file && shown.hand?.path.join() === at.join() ? { file, element: now.element, ...(now.hand ? { hand: now.hand } : {}), at: shown.at } : shown))
  }
  const did = (file: string, back: Turn, again: Turn) => history.did({ undo: () => turn(file, back), redo: () => turn(file, again) })
  /** The board is done with the words typed over: kept, they are written into its file. */
  const typed = async (file: string, path: number[], kept: { text?: string; html: string; was: string } | undefined) => {
    setTyping(null)
    // The keys are the canvas's again (Escape, the tools'), not the board's the words were typed in.
    if (document.activeElement instanceof HTMLIFrameElement && box.current?.contains(document.activeElement)) document.activeElement.blur()
    const was = pickedNow.current
    if (kept === undefined || was?.file !== file || !was.hand || was.hand.path.join() !== path.join()) return
    // Words alone are written as words; a line with things set among them, as the line it is now.
    const edit: HandEdit = kept.text !== undefined ? { kind: 'words', text: kept.text } : { kind: 'words', html: kept.html }
    write(file, was.hand, edit)
    did(file, { at: path, set: link => link.line(path, kept.was), edit: { kind: 'words', html: kept.was } }, { at: path, set: link => link.line(path, kept.html), edit })
    repick(file, await links.current.get(file)?.element(path))
  }
  // The CSS of the element picked, set from its panel: shown on the board at once, written once
  // the person rests (a colour well says every shade on its way).
  const styling = useRef<{ file: string; of: Hand; css: string; step: { before: string; after: string }; timer: ReturnType<typeof setTimeout> } | null>(null)
  const writeStyle = () => {
    const last = styling.current
    styling.current = null
    if (!last) return
    clearTimeout(last.timer)
    write(last.file, last.of, { kind: 'style', css: last.css })
  }
  useEffect(() => writeStyle, [])
  /** A link's address, set from the bar: on the board at once, and written. */
  const relink = async (href: string) => {
    const was = pickedNow.current
    if (!was?.hand) return
    const now = await links.current.get(was.file)?.link(was.hand.path, href)
    if (!now?.hand) return
    repick(was.file, now)
    write(was.file, was.hand, { kind: 'link', href })
    const [path, before] = [was.hand.path, was.hand.href ?? '']
    did(was.file, { at: path, set: link => link.link(path, before), edit: { kind: 'link', href: before } }, { at: path, set: link => link.link(path, href), edit: { kind: 'link', href } })
  }
  const restyle = async (css: string) => {
    const was = pickedNow.current
    if (!was?.hand) return
    const now = await links.current.get(was.file)?.style(was.hand.path, css)
    if (!now?.hand) return
    repick(was.file, now)
    const [file, path] = [was.file, was.hand.path]
    // Another element's CSS waiting to be written goes first.
    const waiting = styling.current?.file === file && styling.current.of.path.join() === path.join() ? styling.current : (writeStyle(), null)
    if (waiting) clearTimeout(waiting.timer)
    // One step of the history for one thing set: every shade a colour well says on its way is the
    // same step, and another property set right after is the next one.
    const goesOn = waiting !== null && changedBetween(waiting.step.after, css).every(property => changedBetween(waiting.step.before, waiting.step.after).includes(property))
    const step = goesOn ? waiting.step : { before: was.hand.css, after: css }
    step.after = css
    styling.current = { file, of: was.hand, css, step, timer: setTimeout(writeStyle, STYLE_REST_MS) }
    if (!goesOn) did(file, { at: path, set: link => link.style(path, step.before), edit: { kind: 'style', css: step.before } }, { at: path, set: link => link.style(path, step.after), edit: { kind: 'style', css: step.after } })
  }
  // The element picked, dragged: it goes where it is dropped among its siblings.
  const reorder = useRef<{ file: string; pointerId: number; from: Point; hand: Hand; moved: boolean } | null>(null)
  const dropAt = async (file: string, of: Hand, point: Point) => {
    const where = placedOf(file)
    const link = links.current.get(file)
    if (!where || !link) return
    const place = await link.place(of.path, ...toWindow(where, point))
    if (!place || place.to === of.path[of.path.length - 1]) return
    const now = await link.move(of.path, place.to)
    if (!now) return
    repick(file, now)
    write(file, of, { kind: 'move', to: place.to })
    const [from, moved] = [of.path[of.path.length - 1]!, [...of.path.slice(0, -1), place.to]]
    did(file, { at: moved, set: link => link.move(moved, from), edit: { kind: 'move', to: from } }, { at: of.path, set: link => link.move(of.path, place.to), edit: { kind: 'move', to: place.to } })
  }

  // A cover's own presses, for the tools that draw or place on a board.
  const asking = useRef(0)
  // The comment tool's press on a board, until it lets go: where it went down.
  const commenting = useRef<{ file: string; pointerId: number; from: Point } | null>(null)
  /** How the pen draws now: as wide on the screen as the bar says, whatever the zoom. */
  const look = () => ({ colour, ...(width !== WIDTH ? { width } : {}), ...(dash ? { style: dash } : {}) })
  /** Start drawing with the pen or a shape, on a board or (no file) on the canvas, at a point of its pixels. */
  const startStroke = (file: string | undefined, point: Point) => {
    const kind = tool as Mark['kind']
    setStroke({ file, mark: kind === 'pen' ? { kind: 'pen', ...look(), points: [[Math.round(point[0]), Math.round(point[1])]] } : { kind, ...look(), from: point, to: point } })
    setPicked(null)
    setSelectedMark(null)
  }
  /** What is being drawn goes on to a point; `end`, the point the pointer is let go at, which a stroke of the pen ends at however near its last. */
  const drawTo = (point: Point, end = false) => {
    const was = strokeNow.current
    if (was) setStroke({ ...was, mark: was.mark.kind === 'pen' ? penTo(was.mark, point, end) : { ...was.mark, to: point } })
  }
  /**
   * What was drawn is kept, the room's, and stays selected, its bar over it: what to do next. A shape
   * drawn, the tool is Select, to move it; the pen goes on. The comment tool's drag (`commenting`):
   * the box opens beside what it drew. It ends at `at`, where the pointer was let go.
   */
  const endStroke = (commenting: boolean, at?: Point) => {
    if (at) drawTo(at, true)
    const drawn = strokeNow.current
    setStroke(null)
    if (!drawn) return
    const drew = drawn.mark
    const mark = drew.kind === 'pen' ? drew : shapeOf(drew.kind, drew.colour, drew.from, drew.to, drew.width, drew.style)
    if (!mark) return
    const file = drawn.file
    // On a board as it is shown now: in its view, a page at its width.
    const state = file !== undefined ? (live[file] ?? states[file]) : undefined
    const pageWidth = file !== undefined && boardOf(file)?.page ? placedOf(file)?.w : undefined
    const id = drawings.add({ ...(file !== undefined ? { file } : {}), mark, ...(state !== undefined ? { state } : {}), ...(pageWidth !== undefined ? { width: pageWidth } : {}) })
    setSelectedMark(id)
    if (drew.kind !== 'pen') setTool('select')
    if (commenting) setDraft({ ask: file !== undefined, ...(file !== undefined ? { file } : {}), at: pinAt(undefined, [mark], [0, 0]), drawn: id })
  }
  const onCoverDown = (file: string) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !onSend) return
    const where = placedOf(file)
    if (!where) return
    const point = toBoard(where, local(event))
    if (drawsWith(tool)) {
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      startStroke(file, point)
    } else if (tool === 'sticky') {
      event.stopPropagation()
      const at: Point = [Math.round(point[0]), Math.round(point[1])]
      setDraft({ ask: false, file, at })
    } else if (tool === 'comment') {
      // A click or a drag, told apart once it moves or lets go.
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      commenting.current = { file, pointerId: event.pointerId, from: local(event) }
      setPicked(null)
      setSelectedMark(null)
    } else if (tool === 'select' && onHand && picked?.file === file && picked.hand && picked.element && within(picked.element.rect, point)) {
      // A press on the element picked: a drag moves it among its siblings, a click picks as ever.
      event.stopPropagation()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      reorder.current = { file, pointerId: event.pointerId, from: local(event), hand: picked.hand, moved: false }
    } else if (pageBoard && tool === 'select') {
      // A page has no canvas to pan: a press picks.
      event.stopPropagation()
      void pickAt(file, local(event))
    }
  }
  const onCoverMove = (file: string) => (event: ReactPointerEvent<HTMLDivElement>) => {
    const where = placedOf(file)
    if (!where) return
    if (strokeNow.current?.file === file) return drawTo(toBoard(where, local(event)))
    const press = commenting.current
    if (press && press.file === file) {
      // The comment tool's press moved: it draws, from where it went down.
      const now = local(event)
      if (Math.hypot(now[0] - press.from[0], now[1] - press.from[1]) < CLICK_SLOP) return
      const [x, y] = toBoard(where, press.from)
      setStroke({ file, mark: penTo({ kind: 'pen', ...look(), points: [[Math.round(x), Math.round(y)]] }, toBoard(where, now)) })
      setHover(null)
      return
    }
    const moving = reorder.current?.file === file ? reorder.current : null
    if (moving) {
      // The element picked is dragged: a line shows where it would go.
      const now = local(event)
      if (!moving.moved && Math.hypot(now[0] - moving.from[0], now[1] - moving.from[1]) < CLICK_SLOP) return
      moving.moved = true
      setHover(null)
      const ask = ++asking.current
      requestAnimationFrame(() => {
        if (ask !== asking.current) return
        void links.current
          .get(file)
          ?.place(moving.hand.path, ...toWindow(where, now))
          .then(place => ask === asking.current && reorder.current === moving && setPlacing(place ? { file, line: place.line } : null))
      })
      return
    }
    if ((tool !== 'select' && tool !== 'comment') || drag.current?.dragged || !onSend) return
    // What a click here would pick, the innermost thing under the pointer, asked of the board at most once a frame.
    const ask = ++asking.current
    const point = toWindow(where, local(event))
    requestAnimationFrame(() => {
      if (ask !== asking.current) return
      void links.current
        .get(file)
        ?.pickAt(...point)
        .then(found => ask === asking.current && setHover(found ? { file, element: found.element, ...(found.control && tool === 'select' && !pointing ? { control: true as const } : {}) } : null))
    })
  }
  const onCoverUp = (file: string) => (event: ReactPointerEvent<HTMLDivElement>) => {
    const moving = reorder.current?.file === file ? reorder.current : null
    if (moving) {
      reorder.current = null
      asking.current++
      setPlacing(null)
      if (moving.moved) void dropAt(file, moving.hand, local(event))
      else void pickAt(file, local(event))
      return
    }
    const press = commenting.current?.file === file ? commenting.current : null
    commenting.current = null
    if (!strokeNow.current) {
      // The comment tool's click: the box opens beside the element under it.
      if (press) void commentAt(file, local(event))
      return
    }
    const where = placedOf(file)
    endStroke(press !== null, where && toBoard(where, local(event)))
  }

  /** The comment tool's click on a board: the box opens beside the element under the point, else at the point. */
  const commentAt = async (file: string, point: Point) => {
    const where = placedOf(file)
    if (!where) return
    const element = await links.current.get(file)?.elementAt(...toWindow(where, point))
    const at = toBoard(where, point)
    setHover(null)
    if (element) {
      const chosen: Picked = { file, element, at }
      setPicked(chosen)
      commentOnPicked(chosen)
    } else {
      const pressed: Point = [Math.round(at[0]), Math.round(at[1])]
      setDraft({ ask: true, file, at: pressed })
    }
  }

  /** Close the comment box unsent: what the comment tool drew for it is taken back. */
  const closeDraft = () => {
    if (draft?.drawn !== undefined) removeMark(draft.drawn)
    setDraft(null)
  }

  const removeMark = (id: string) => {
    drawings.remove(id)
    setSelectedMark(was => (was === id ? null : was))
  }
  /** Whether a drawing is this page's person's: all are on a computer of one person. */
  const isMine = (drawing: Drawing) => room?.login === undefined || drawing.by === undefined || drawing.by === room.login
  /** Whether a drawing shows on its board as the board is shown now; one on the canvas, while the canvas is. */
  const shows = (drawing: Drawing) => {
    const where = whereOf(drawing.file)
    return where !== undefined && fits(drawing, where)
  }
  /** The drawings that go with a comment on board `file` (none: on the canvas): the one selected, and what this page's person drew there and sent with none yet. */
  const goingWith = (file: string | undefined) => drawings.all.filter(each => each.file === file && shows(each) && (each.id === selectedMark || (each.asked === undefined && isMine(each))))
  const drawnOn = (file: string | undefined) => goingWith(file).map(each => each.mark)

  /** Open the comment box on a mark drawn: about the drawing on its board, every mark of it going with it; on the canvas, a note for people. */
  const commentOnMark = (id: string, ask = true) => {
    const chosen = drawings.all.find(each => each.id === id)
    if (!chosen) return
    const marks = drawnOn(chosen.file)
    setDraft({ ask: ask && chosen.file !== undefined, ...(chosen.file !== undefined ? { file: chosen.file } : {}), at: pinAt(undefined, marks, [0, 0]) })
  }
  /** Open the comment box on what is picked: an element, or a whole board; what was drawn on its board goes with it. */
  const commentOnPicked = (chosen: Picked, ask = true) => {
    const element = chosen.element
    setDraft({
      ask,
      file: chosen.file,
      ...(element ? { element } : {}),
      at: pinAt(element, drawnOn(chosen.file), chosen.at),
    })
  }

  // The toolbar's Ask the agent: the bar over the toolbar, "Describe a change" (`AskBar`). What is
  // typed in it is an ask about what is selected: the drawing selected, with every mark of its
  // board; else what is picked, an element or a whole board; else what this page's person drew
  // last and sent with no comment yet. With none of them, about the whole design.
  const askAbout = (): { file: string; element?: PickedElement; at: Point; label: string } | undefined => {
    const drawn = (file: string | undefined) => (file !== undefined && boardOf(file) ? { file, at: [0, 0] as Point, label: `What is drawn on ${boardOf(file)!.title}` } : undefined)
    const chosen = selectedMark !== null ? drawings.all.find(each => each.id === selectedMark) : undefined
    if (chosen) return drawn(chosen.file)
    if (picked) return { file: picked.file, ...(picked.element ? { element: picked.element } : {}), at: picked.at, label: picked.element?.label ?? `The whole of ${boardOf(picked.file)?.title ?? picked.file}` }
    return drawn(drawings.all.filter(each => each.asked === undefined && isMine(each) && shows(each)).at(-1)?.file)
  }
  const sendAsk = async (text: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    const about = askAbout()
    // About the whole design, it is kept with one board, which the agent's picture is of: the one shown alone, else the one picked, else the first. No pin shows for it.
    const board = about ? boardOf(about.file) : (pageBoard ?? design.boards.find(each => each.file === design.picked) ?? design.boards[0])
    if (!onSend || !board) return { ok: false, error: 'This page has no board yet.' }
    const going = about ? goingWith(board.file) : []
    const marks = going.map(each => each.mark)
    const state = live[board.file] ?? states[board.file]
    const width = board.page ? placedOf(board.file)?.w : undefined
    const sent = await onSend({
      kind: 'ask',
      board: board.file,
      text,
      at: !about ? [board.w - 16, 16] : marks.length > 0 || about.element ? pinAt(about.element, marks, about.at) : about.at,
      ...(state !== undefined ? { state } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(about?.element ? { element: about.element } : {}),
      marks,
      ...(about ? {} : { whole: true }),
    })
    if (!sent.ok) return sent
    closeAsk()
    setPicked(null)
    // What was drawn on its board went with it: it stays, and says so.
    drawings.asked(
      going.map(each => each.id),
      sent.comment.id,
    )
    setSelectedMark(null)
    setTool('select')
    if (sent.warning !== undefined) setHint(sent.warning)
    return { ok: true }
  }
  // An element pointed at for the bar's ask: picked, the pointing is over.
  useEffect(() => {
    if (pointing && picked?.element) setPointing(false)
  }, [pointing, picked])

  const send = async (text: string, asking: boolean): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!draft || !onSend) return { ok: false, error: 'Nothing to send.' }
    const file = draft.file
    const going = goingWith(file)
    const marks = going.map(each => each.mark)
    const board = file !== undefined ? boardOf(file) : undefined
    const state = file !== undefined ? (live[file] ?? states[file]) : undefined
    const width = board?.page && file !== undefined ? placedOf(file)?.w : undefined
    const sent = await onSend({
      kind: asking && file !== undefined ? 'ask' : 'note',
      ...(file !== undefined ? { board: file } : {}),
      text,
      at: marks.length > 0 || draft.element ? pinAt(draft.element, marks, draft.at) : draft.at,
      ...(state !== undefined ? { state } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(draft.element ? { element: draft.element } : {}),
      marks,
    })
    if (!sent.ok) return sent
    setDraft(null)
    setPicked(null)
    // What was drawn on its board went with it: it stays, and says so.
    drawings.asked(
      going.map(each => each.id),
      sent.comment.id,
    )
    setSelectedMark(null)
    setTool('select')
    // The box closes; its pin stays, and the agent's cursor stands by it while it works on it.
    if (sent.warning !== undefined) setHint(sent.warning)
    return { ok: true }
  }

  const says = (file: string) => (said: BoardSays) => {
    if (said.designs === 'state') {
      setLive(was => ({ ...was, [file]: said.state }))
      onState?.(file, said.state)
    } else if (said.designs === 'scroll') setScrolls(was => ({ ...was, [file]: [said.x, said.y] }))
    else if (said.designs === 'size') {
      setPageSizes(was => (was[file]?.w === said.w && was[file]?.h === said.h ? was : { ...was, [file]: { w: said.w, h: said.h } }))
      // The board drawn again, or laid out anew: what is picked is read as it is now.
      void refresh(file)
    }
    else if (said.designs === 'go') follow(file, said.file)
    else if (said.designs === 'words') void typed(file, said.path, said.html !== undefined && said.was !== undefined ? { html: said.html, was: said.was, ...(said.text !== undefined ? { text: said.text } : {}) } : undefined)
  }
  /**
   * A link pressed in a board to another board of the design (`booking.html`). Alone, that board is
   * shown in its place. On the canvas, the view moves so that it stands where the board pressed
   * stood, and it is the one in use if that one was: the next press is on it.
   */
  const follow = (from: string, to: string) => {
    const [left, shown] = [boardOf(from), boardOf(to)]
    if (!left || !shown || from === to) return
    if (pageBoard) {
      setAloneFile(to)
      setAlonePan(0)
      setPicked(null)
      setHover(null)
    } else if (view) {
      setView(panBy(view, (left.x - shown.x) * view.scale, (left.y - shown.y) * view.scale))
      setEntered(was => (was === from ? to : was))
    }
  }
  const linkOf = (file: string) => (link: BoardLink | null) => {
    if (link) return void links.current.set(file, link)
    links.current.delete(file)
    // A board drawn again while its words were typed over: nobody types in it now, its cover is back.
    setTyping(was => (was === file ? null : was))
  }

  const middle = (factor: number) => view && setView(zoomAt(view, size.w / 2, size.h / 2, factor))
  const fitAll = () => setView(fitView(bounds, size.w, size.h, 1, FIT_ROOM))
  /** Zoom to the board selected: the one picked by its title, or the one what is picked or drawn is on. */
  const zoomToSelected = () => {
    const file = picked?.file ?? drawings.all.find(each => each.id === selectedMark)?.file
    const board = file !== undefined ? boardOf(file) : undefined
    if (board) setView(fitView(board, size.w, size.h, MAX_SCALE, FIT_ROOM))
    else setHint(`Click a board's title to select it, then press ${withShift('2')} to zoom to it.`)
  }

  /** Go to a board: on the canvas, the view fits it; shown alone, it is shown in its place. `follow`: the agent's change, which keeps the view following it. */
  const goToBoard = (file: string, followed = false) => {
    const board = boardOf(file)
    if (!board || size.w === 0) return
    if (pageBoard) {
      if (played || pageBoard.file === file) return
      setAloneFile(file)
      setAlonePan(0)
      setPicked(null)
      return
    }
    const next = fitView(board, size.w, size.h, 1, FIT_ROOM)
    if (followed) {
      moved.current = true
      setViewState(next)
    } else setView(next)
  }
  const goneTo = useRef(goTo?.n)
  useEffect(() => {
    if (goTo === undefined || goTo.n === goneTo.current) return
    goneTo.current = goTo.n
    goToBoard(goTo.file)
    // `goToBoard` reads the canvas as it is when the page names the board.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goTo?.n])
  // A board the agent wrote while it is followed: the view goes to it. Not one this page's own edits wrote.
  const stampsSeen = useRef(written)
  // When the agent was last seen at work: its last board and its end may come in the same read.
  const workedAt = useRef(0)
  if (followed !== undefined) workedAt.current = Date.now()
  useEffect(() => {
    const before = stampsSeen.current
    stampsSeen.current = written
    if (Date.now() - workedAt.current > FOLLOW_AFTER_MS || !following) return
    const changed = design.boards.filter(board => written[board.file] !== undefined && written[board.file] !== before[board.file] && !owns[board.file]?.marks.includes(written[board.file]!))
    if (changed.length > 0) goToBoard(changed.at(-1)!.file, true)
    // Each new read of the boards is looked at once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [written])
  // The page's own, when it has some: it knows the boards of every page of the design.
  const pageLinks = useBoardLinks()
  const ownLinks = useMemo(() => ({ boards: design.boards, go: (file: string) => goToBoardNow.current(file) }), [design.boards])
  const boardLinks = pageLinks ?? ownLinks
  const goToBoardNow = useRef(goToBoard)
  goToBoardNow.current = goToBoard

  /** The address that opens the design on one board alone, in the view the board shows now. */
  const linkTo = (file: string) => {
    const state = live[file] ?? states[file]
    const query = withStates(withBoardView('', { board: file }), state !== undefined ? { [file]: state } : {})
    return `${new URL(host.pageHref('designs', designPath(at.folder), at.projectId), window.location.href).href}?${query}`
  }
  const copyLink = (file: string) =>
    void navigator.clipboard?.writeText(linkTo(file)).then(
      () => setHint('Link copied: it opens this board alone.'),
      () => setHint('Could not copy the link.'),
    )
  /** A board's picture, as it is shown now: a page at the width it has alone, as tall as its page. */
  const pngOf = (file: string): Promise<Blob> => {
    const board = boardOf(file)
    const state = live[file] ?? states[file]
    const shownAlone = pageBoard?.file === file ? placedOf(file) : undefined
    return boardPng(host, { ...at, file }, { ...(state !== undefined ? { state } : {}), ...(board?.page ? { width: shownAlone?.w ?? board.w, height: pageSizes[file]?.h } : {}) })
  }
  const said = (err: unknown) => setHint(err instanceof Error ? err.message : String(err))
  const downloadPng = (file: string) => {
    setHint('Drawing the picture…')
    pngOf(file).then(png => {
      download(png, pngName({ folder: at.folder, file }))
      setHint(null)
    }, said)
  }
  const copyAsPng = (file: string) => {
    setHint('Drawing the picture…')
    copyPng(pngOf(file)).then(() => setHint('Copied as PNG.'), said)
  }
  /** A board's HTML, as its file has it, for pasting elsewhere. */
  const copyAsHtml = (file: string) =>
    void boardHtml(host, { ...at, file, stamp: written[file] })
      .then(html => (html === null ? Promise.reject(new Error('The board is not written yet.')) : navigator.clipboard.writeText(html)))
      .then(() => setHint('Copied as HTML.'), said)
  // A board renamed, copied or deleted from its menu: written into the design, and a step of the
  // page's history, so ⌘Z takes it back: the old title, the copy gone, the deleted board back.
  const [renaming, setRenaming] = useState<string | null>(null)
  // The view stays where it is: the boards changing by the person's hand is no reason to fit them again.
  const boards = (doing: Promise<{ ok: true } | { ok: false; error: string }> | undefined, done?: () => void) => {
    moved.current = true
    void doing?.then(result => (result.ok ? done?.() : setHint(result.error)), said)
  }
  const renameBoard = (file: string, title: string) => {
    setRenaming(null)
    const was = boardOf(file)?.title
    const next = title.replace(/\s+/g, ' ').trim()
    if (!onBoards || was === undefined || next === '' || next === was) return
    boards(onBoards.rename(file, next), () => history.did({ undo: () => boards(onBoards.rename(file, was)), redo: () => boards(onBoards.rename(file, next)) }))
  }
  const duplicateBoard = (file: string) => {
    moved.current = true
    void onBoards?.duplicate(file).then(made => {
      if (!made.ok) return setHint(made.error)
      history.did({ undo: () => boards(onBoards.remove(made.copy)), redo: () => boards(onBoards.restore(made.copy)) })
      // Their own copy is no news to them.
      arrivals.own(made.copy)
      setPicked({ file: made.copy, at: [0, 0] })
    }, said)
  }
  const deleteBoard = (file: string) => {
    const title = boardOf(file)?.title ?? file
    boards(onBoards?.remove(file), () => {
      history.did({ undo: () => boards(onBoards?.restore(file)), redo: () => boards(onBoards?.remove(file)) })
      setPicked(was => (was?.file === file ? null : was))
      setHint(`Deleted ${title}. ${withMod('Z')} puts it back.`)
      // Its menu went with it, and the keyboard with the menu.
      if (document.activeElement === document.body) box.current?.focus({ preventScroll: true })
    })
  }
  const using = (file: string) => entered === file || (pageBoard !== undefined && (tool === 'hand' || played))
  const drawing = drawsWith(tool)
  /** Select edits the boards by hand: a double click types over words, it does not use the board. */
  const byHand = tool === 'select' && onHand !== undefined

  /**
   * Whether a comment's pin is drawn: the open one's, and those the page lists; unsaid, those not
   * resolved. Never an ask of the whole design's: it is about no place, and lives in the asks' history
   * and the list of comments.
   */
  const pinned = (comment: Comment) => !comment.whole && (comment.id === focused || (!played && (pins ? pins.includes(comment.id) : comment.resolved === undefined)))
  /** Whether a comment's marks are drawn clearly: it is open, or its pin or its card is pointed at. */
  const isLit = (comment: Comment) => comment.id === focused || comment.id === lit || comment.id === pinLit
  /** Whether what was made on a board (a comment, a drawing) fits the board as shown: in the view it was made on, a page at the width it had. */
  const fits = (made: { state?: string | undefined; width?: number | undefined }, where: Placed) => {
    const shown = live[where.file] ?? states[where.file]
    return (made.state === undefined || made.state === shown) && (made.width === undefined || Math.abs(made.width - where.w) < 2)
  }

  /**
   * The marks over one board: what is drawn on it as shown, each a press of Select to select and
   * drag it, and what is being drawn; over them the marks a comment went with, while it is open or
   * pointed at, as they were when it went.
   */
  const marksOver = (where: Placed) => {
    // The canvas is placed as a board with no file.
    const file = where.file === '' ? undefined : where.file
    const svg = (marks: readonly Mark[]) => marksSvg(marks, WIDTH, where.scale)
    const kept = comments.filter(comment => comment.board === file && comment.marks.length > 0 && isLit(comment))
    const shown = drawings.all.filter(each => each.file === file && fits(each, where))
    const now = stroke && stroke.file === file ? stroke.mark : undefined
    // Played, the board is the page itself: nothing drawn is over it.
    if (played || (kept.length === 0 && shown.length === 0 && !now)) return null
    const selecting = tool === 'select' && onSend !== undefined
    return (
      <g key={where.file} data-marks-over={where.file} transform={`translate(${where.left - where.scrollX * where.scale} ${where.top - where.scrollY * where.scale}) scale(${where.scale})`}>
        {shown.map(each => (
          <g key={each.id} data-drawn={each.id} data-selected={each.id === selectedMark}>
            <g dangerouslySetInnerHTML={{ __html: svg([each.mark]) }} />
            {/* Wider than the mark, unseen, solid: what a press of Select takes it by. */}
            <g
              className={cn(selecting ? 'cursor-move' : 'pointer-events-none')}
              style={selecting ? { pointerEvents: 'stroke' } : undefined}
              onPointerDown={event => {
                if (!selecting || event.button !== 0) return
                setPicked(null)
                setSelectedMark(each.id)
                startMove(event, each, 'all')
              }}
              dangerouslySetInnerHTML={{ __html: svg([solid({ ...each.mark, colour: 'transparent', width: (each.mark.width ?? WIDTH) + 12 })]) }}
            />
          </g>
        ))}
        {kept.map(comment => (
          <g key={comment.id} data-marks={comment.id} data-lit dangerouslySetInnerHTML={{ __html: svg(comment.marks) }} />
        ))}
        {now && <g dangerouslySetInnerHTML={{ __html: svg([now]) }} />}
      </g>
    )
  }

  /** Where a box of a board's (or the canvas's) pixels is on the screen. */
  const onScreen = (file: string | undefined, near: Box) => {
    const where = whereOf(file)
    if (!where) return undefined
    const [x, y] = toScreen(where, [near.x, near.y])
    return { x, y, w: near.w * where.scale, h: near.h * where.scale }
  }
  /** The bar over what is selected: centred over it, kept in the view. */
  const barOver = (rect: { x: number; y: number; w: number; h: number }, half = 170) => ({ left: Math.min(Math.max(rect.x + rect.w / 2, half), size.w - half), top: Math.max(52, rect.y - 10) })

  /**
   * The drawing selected, marked as selected: a dashed box around it; a line or an arrow, its ends
   * and its bend, each a handle to drag.
   */
  const selectedMarks = () => {
    if (!chosenMark || !onSend || draft) return null
    const where = whereOf(chosenMark.file)
    const rect = onScreen(chosenMark.file, marksBounds([chosenMark.mark])!)
    if (!where || !rect) return null
    const mark = chosenMark.mark
    if (!bends(mark.kind)) {
      const pad = (mark.width ?? WIDTH) / 2 + 4
      return <div aria-hidden data-mark-selected className="pointer-events-none absolute rounded-[3px] outline-1 outline-info outline-dashed" style={{ left: rect.x - pad, top: rect.y - pad, width: rect.w + 2 * pad, height: rect.h + 2 * pad }} />
    }
    const line = mark as Extract<Mark, { from: Point }>
    const handles: [MarkPart, Point][] = [
      ['from', line.from],
      ['bend', bendOf(line)],
      ['to', line.to],
    ]
    return handles.map(([part, point]) => {
      const [x, y] = toScreen(where, point)
      return (
        <span
          key={part}
          aria-hidden
          data-mark-handle={part}
          onPointerDown={event => tool === 'select' && event.button === 0 && startMove(event, chosenMark, part)}
          className={cn('absolute size-2.5 -translate-x-1/2 -translate-y-1/2 cursor-move border border-info bg-white', part === 'bend' ? 'rounded-full' : 'rounded-[2px]')}
          style={{ left: x, top: y }}
        />
      )
    })
  }
  const chosenMark = selectedMark !== null ? drawings.all.find(each => each.id === selectedMark && shows(each)) : undefined

  /** How the drawing selected is drawn, as its bar changes it. The colour picked is the pen's too, from then on. */
  const lookOf = (drawing: Drawing): Look => {
    const mark = drawing.mark
    const restyled = (style: DashStyle | undefined): Mark => (style ? { ...mark, style } : solid(mark))
    return {
      colour: mark.colour,
      width: mark.width ?? WIDTH,
      style: mark.style,
      onColour: to => {
        drawings.change(drawing.id, { ...mark, colour: to })
        setColour(to)
      },
      onWidth: to => drawings.change(drawing.id, { ...mark, width: to }),
      onStyle: style => drawings.change(drawing.id, restyled(style)),
    }
  }

  /**
   * Where the drawing selected's bar stands: over it, else under it when over it is a board's title
   * (or the top of the view), so it never covers one.
   */
  const drawingBarAt = (rect: { x: number; y: number; w: number; h: number }, pad: number) => {
    const half = 90
    const left = Math.min(Math.max(rect.x + rect.w / 2, half), size.w - half)
    const above = rect.y - pad - 8
    const titles = pageBoard ? [] : placed.map(where => ({ left: where.left, right: where.left + where.w * where.scale, top: titleTop(where, placed) ?? where.top, bottom: where.top }))
    const covers = titles.some(title => title.left < left + half && title.right > left - half && title.top < above && title.bottom > above - BAR_H)
    if (!covers && above - BAR_H >= 52) return { style: { left, top: above }, below: false }
    return { style: { left, top: rect.y + rect.h + pad + 8 }, below: true }
  }

  /** The bar over what is selected: a drawing (how it is drawn, delete, the bubble), or an element or a board (the bubble). */
  const selectionBar = () => {
    if (chosenMark) {
      const rect = onScreen(chosenMark.file, marksBounds([chosenMark.mark])!)
      if (!rect) return null
      const at = drawingBarAt(rect, (chosenMark.mark.width ?? WIDTH) / 2 + 4)
      return <DrawingBar style={at.style} below={at.below} look={lookOf(chosenMark)} onDelete={() => removeMark(chosenMark.id)} onComment={() => commentOnMark(chosenMark.id)} />
    }
    if (!picked) return null
    const board = boardOf(picked.file)
    const rect = onScreen(picked.file, picked.element ? picked.element.rect : { x: 0, y: 0, w: board?.w ?? 0, h: 0 })
    if (!rect) return null
    // Over an element, clear of its handles; over a whole board, clear of its title.
    if (!picked.element) return <SelectionBar what={`the whole of ${board?.title ?? picked.file}`} style={barOver({ ...rect, y: rect.y - 22 })} onComment={() => commentOnPicked(picked)} />
    const hand = byHand ? picked.hand : undefined
    // Over the element, clear of its handles.
    return (
      <ElementBar
        what={picked.element.label}
        hand={hand}
        panel={panelOpen}
        style={barOver({ ...rect, y: rect.y - 4 }, barHalf(hand, panelOpen))}
        onStyle={css => void restyle(css)}
        onLink={href => void relink(href)}
        onComment={() => commentOnPicked(picked)}
        onPanel={() => {
          if (!panelOpen) void refresh(picked.file)
          setPanelOpen(!panelOpen)
        }}
      />
    )
  }

  /** The side the picked element's panel stands at: the right; the left when the element was pressed under the right, so the next press there is the board's still. */
  const panelSide = (file: string, pressed: Point): 'left' | 'right' => {
    const at = onScreen(file, pointBox(pressed))
    return at && at.x > size.w - HAND_PANEL_WIDTH - 24 ? 'left' : 'right'
  }
  /** The line where the element being dragged would go. */
  const lineAt = (file: string, line: Rect) => {
    const at = onScreen(file, line)
    return at && <div aria-hidden data-place-line className="pointer-events-none absolute rounded-full bg-info" style={{ left: at.x, top: at.y, width: Math.max(2, at.w), height: Math.max(2, at.h) }} />
  }
  const outline = (file: string, element: PickedElement, tone: 'hover' | 'picked') => {
    const where = placedOf(file)
    if (!where) return null
    const [x, y] = toScreen(where, [element.rect.x, element.rect.y])
    const w = element.rect.w * where.scale
    const h = element.rect.h * where.scale
    return (
      <div aria-hidden data-outline={tone} className={cn('pointer-events-none absolute rounded-[3px]', tone === 'picked' ? 'outline-2 outline-offset-1 outline-info' : 'outline-1 outline-info')} style={{ left: x, top: y, width: w, height: h }}>
        {tone === 'picked' && (
          <>
            {(['-top-1 -left-1', '-top-1 -right-1', '-bottom-1 -left-1', '-bottom-1 -right-1'] as const).map(corner => (
              <span key={corner} data-handle className={cn('absolute size-2 rounded-[2px] border border-info bg-white', corner)} />
            ))}
          </>
        )}
      </div>
    )
  }

  /**
   * The comments' pins as drawn now: those near one another on the screen as one, with how many;
   * and the comments whose pins are out of the view, which "More comments" goes to.
   */
  const pinsShown = (() => {
    const at: { id: string; x: number; y: number }[] = []
    const away: string[] = []
    for (const comment of comments) {
      const where = whereOf(comment.board)
      if (!where || !pinned(comment)) continue
      const [x, y] = toScreen(where, comment.at)
      if (pageBoard && (y < where.top - 8 || y > where.top + where.h * where.scale)) continue
      if (x < 0 || y < 0 || x > size.w || y > size.h) {
        if (!pageBoard && size.w > 0) away.push(comment.id)
        continue
      }
      at.push({ id: comment.id, x, y })
    }
    return { groups: pinGroups(at, PIN_GAP, focused), away }
  })()

  /** The agent's cursor, while it works on an ask: by the pin of the newest ask waiting on it that is drawn. */
  const working = (() => {
    if (!work) return undefined
    const waiting = comments.filter(comment => owed(comment) && pinned(comment)).sort((a, b) => (asksOf(a).at(-1)?.at ?? '').localeCompare(asksOf(b).at(-1)?.at ?? '')).at(-1)
    const where = waiting && whereOf(waiting.board)
    if (!waiting || !where) return undefined
    const [x, y] = toScreen(where, waiting.at)
    if (x < 0 || y < 0 || x > size.w || y > size.h) return undefined
    // Right of the pin, its name with it; by the canvas's right edge, left of it.
    const room = 30 + 24 + work.name.length * 7
    return { name: work.name, x: x + room <= size.w ? x + 30 : x - room + 24, y: y - 6 }
  })()

  /** Where a comment's pin goes on the screen, and its card beside what it is about (the element, what was drawn), clear of it: never over it. */
  const draftAt = (made: Draft) => {
    const drawn = made.file !== undefined ? drawnOn(made.file) : []
    const point = made.file !== undefined && (made.element || drawn.length > 0) ? pinAt(made.element, drawn, made.at) : made.at
    const at = onScreen(made.file, pointBox(point)) ?? { x: size.w / 2, y: size.h / 2 }
    const about = (made.element ? onScreen(made.file, made.element.rect) : drawn.length > 0 ? onScreen(made.file, marksBounds(drawn)!) : undefined) ?? { x: at.x, y: at.y - 28, w: 28, h: 28 }
    return { pin: { left: at.x, top: at.y }, card: besideBox(about, { w: 288, h: 110 }, { w: size.w, h: size.h - 64 }) }
  }

  /**
   * The thread open beside what its comment is about, clear of it, kept in the view. None while its
   * pin is not on the canvas. An ask of the whole design has no pin: its thread stands at the
   * canvas's top right, whatever is shown.
   */
  const threadAt = (comment: Comment): CSSProperties | undefined => {
    const w = 320
    // Clear of a panel of the page at the canvas's right.
    const free = size.w - aside
    // Its foot above the toolbar, and above the stack over it when there is one.
    const clear = Math.max(72, foot + 12)
    if (comment.whole) return { left: Math.max(8, free - 8 - w), top: 8, maxHeight: Math.max(160, size.h - 8 - clear) }
    const where = whereOf(comment.board)
    if (!where) return undefined
    const [x, y] = toScreen(where, comment.at)
    // Beside what it is about, clear of it: the element, else what was drawn, else its pin.
    const about = (comment.element ? onScreen(comment.board, comment.element.rect) : comment.marks.length > 0 ? onScreen(comment.board, marksBounds(comment.marks)!) : undefined) ?? { x, y: y - 28, w: 28, h: 28 }
    const { left, top } = besideBox(about, { w, h: 200 }, { w: free, h: size.h - clear + 8 })
    return { left, top, maxHeight: Math.max(160, size.h - top - clear) }
  }

  const zoom = view && !pageBoard && (
    <>
      <Press label="Zoom out" onClick={() => middle(1 / ZOOM_STEP)}>
        <Minus aria-hidden className="size-4" />
      </Press>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="sm" aria-label={`Zoom ${percent(view.scale)}: reset to 100%`} className="w-14 justify-center tabular-nums" onClick={() => middle(1 / view.scale)} />}>{percent(view.scale)}</TooltipTrigger>
        <TooltipContent>
          Zoom to 100% <kbd className="ml-1 font-sans text-muted-foreground">{withShift('0')}</kbd>
        </TooltipContent>
      </Tooltip>
      <Press label="Zoom in" onClick={() => middle(ZOOM_STEP)}>
        <Plus aria-hidden className="size-4" />
      </Press>
      {!compact && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="sm" onClick={fitAll} />}>Fit</TooltipTrigger>
          <TooltipContent>
            Fit all boards <kbd className="ml-1 font-sans text-muted-foreground">{withShift('1')}</kbd>
          </TooltipContent>
        </Tooltip>
      )}
    </>
  )

  return (
    // The keyboard stays on the canvas when what had it goes (a comment's box closed or sent, a thread closed): not on the page's first press, a ring around it.
    <FocusHome landing={box} className="contents">
    <BoardLinksContext.Provider value={boardLinks}>
    <div
      ref={box}
      tabIndex={-1}
      role="application"
      data-own-escape
      aria-label={`${design.title}: its boards on ${pageBoard ? 'a page' : 'a canvas'}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        setHover(null)
        room?.point(null)
      }}
      style={GROUND}
      className={cn('relative min-h-0 touch-none overflow-hidden outline-none select-none', pageBoard ? 'cursor-default' : panning || tool === 'hand' ? (panning ? 'cursor-grabbing' : 'cursor-grab') : tool === 'sticky' && onSend ? 'cursor-copy' : (tool === 'comment' || drawing || pointing) && onSend ? 'cursor-crosshair' : 'cursor-default', className)}
    >
      {view && !pageBoard && <Dots view={view} />}
      {view && !pageBoard && (
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
          {design.boards.map(board => (
            <BoardBox key={board.file} waited={written[board.file] !== undefined} className="absolute overflow-hidden shadow-sm" style={{ left: board.x, top: board.y, width: board.w, height: board.h }}>
              {written[board.file] === undefined ? (
                <Unwritten board={board} working={writing !== undefined} scale={view.scale} />
              ) : (
                <BoardFrame key={redraws[board.file] ?? 0} board={board} at={{ ...at, file: board.file, stamp: written[board.file] }} state={states[board.file]} onSays={says(board.file)} link={linkOf(board.file)} own={owns[board.file]} />
              )}
            </BoardBox>
          ))}
        </div>
      )}
      {pageBoard &&
        placed.map(where => (
          <BoardBox key={where.file} waited={written[pageBoard.file] !== undefined} data-board-alone={sized} className="absolute overflow-hidden shadow-sm" style={{ left: where.left, top: where.top, width: where.w * where.scale, height: where.h * where.scale }}>
            {written[pageBoard.file] === undefined ? (
              <Unwritten board={pageBoard} working={writing !== undefined} scale={where.scale} style={{ width: where.w, height: where.h, ...(where.scale !== 1 ? { transform: `scale(${where.scale})`, transformOrigin: '0 0' } : {}) }} />
            ) : (
              <BoardFrame
                key={redraws[pageBoard.file] ?? 0}
                own={owns[pageBoard.file]}
                board={pageBoard}
                at={{ ...at, file: pageBoard.file, stamp: written[pageBoard.file] }}
                state={states[pageBoard.file]}
                onSays={says(pageBoard.file)}
                link={linkOf(pageBoard.file)}
                style={{ width: where.w, height: where.h, ...(where.scale !== 1 ? { transform: `scale(${where.scale})`, transformOrigin: '0 0' } : {}) }}
              />
            )}
          </BoardBox>
        ))}
      {placed.map(where => {
        const board = boardOf(where.file)!
        const width = where.w * where.scale
        const height = where.h * where.scale
        const isPicked = pickedBoard === where.file
        const inUse = using(where.file)
        const titleAt = pageBoard ? undefined : titleTop(where, placed)
        return (
          <Fragment key={where.file}>
            {/* Its title at the left, as wide as the board at most, cut short with an ellipsis; its icons at the right while it is pointed at. */}
            {titleAt !== undefined && (
              <div data-canvas-tools data-board-title={where.file} className="group/title absolute flex items-center gap-1" style={{ left: where.left, top: titleAt, width, height: TITLE_H }}>
                {renaming === where.file && (
                  <input
                    autoFocus
                    aria-label={`A new title for ${board.title}`}
                    defaultValue={board.title}
                    onFocus={event => event.target.select()}
                    onPointerDown={event => event.stopPropagation()}
                    onBlur={event => renameBoard(where.file, event.target.value)}
                    onKeyDown={event => {
                      event.stopPropagation()
                      if (event.nativeEvent.isComposing) return
                      // Enter keeps it: the keyboard goes back to the canvas, and the field, left, says its title.
                      if (event.key === 'Enter') box.current?.focus({ preventScroll: true })
                      else if (event.key === 'Escape') setRenaming(null)
                    }}
                    className="min-w-0 flex-1 rounded-sm bg-card px-1 text-xs leading-4 text-foreground ring-1 ring-info outline-none"
                  />
                )}
                <button
                  type="button"
                  onClick={() => onSend && setPicked({ file: where.file, at: [board.w - 16, 16] })}
                  onDoubleClick={() => onBoards && setRenaming(where.file)}
                  className={cn('min-w-0 truncate text-left text-xs leading-4 text-muted-foreground hover:text-foreground', picked?.file === where.file && !picked.element && 'text-info', renaming === where.file && 'hidden')}
                >
                  {board.title}
                  {isPicked && <span className="ml-1.5 font-medium text-success">Picked</span>}
                  {typing === where.file ? (
                    <span data-use-hint className="ml-1.5 text-faint-foreground">
                      · Editing text: Enter or Esc saves it
                    </span>
                  ) : inUse ? (
                    <span data-use-hint className="ml-1.5 text-faint-foreground">
                      · In use: Esc to leave
                    </span>
                  ) : (
                    resting === where.file &&
                    !drawing &&
                    !byHand &&
                    tool !== 'sticky' && (
                      <span data-use-hint className="ml-1.5 text-faint-foreground">
                        · Double-click to use it
                      </span>
                    )
                  )}
                </button>
                <div data-board-icons={where.file} className={cn('ml-auto shrink-0 gap-0.5 group-focus-within/title:flex group-hover/title:flex', over === where.file ? 'flex' : 'hidden')}>
                  <BoardPress label={`Play from ${board.title}: click through the boards`} onClick={() => play(where.file, 'canvas')}>
                    <Play aria-hidden className="size-3" />
                  </BoardPress>
                  <BoardPress label={`Open ${board.title} alone`} onClick={() => showAlone(where.file)}>
                    <Maximize2 aria-hidden className="size-3" />
                  </BoardPress>
                  <BoardPress label={`Download ${board.title} as PNG`} onClick={() => downloadPng(where.file)}>
                    <Download aria-hidden className="size-3" />
                  </BoardPress>
                </div>
              </div>
            )}
            {/* Closed, the keyboard is the canvas's, unless a field took it (a title typed over): the menu would give it to the first board's frame, and the keys after it (⌘Z, Delete) with it. */}
            <ContextMenu onOpenChangeComplete={(open: boolean) => !open && !typedInto(document.activeElement) && box.current?.focus({ preventScroll: true })}>
              <ContextMenuTrigger
                render={
                  <div
                    data-board-cover={where.file}
                    aria-hidden
                    onPointerEnter={() => {
                      rest(where.file)
                      setOver(where.file)
                    }}
                    onPointerLeave={() => {
                      rest(null)
                      setOver(was => (was === where.file ? null : was))
                      // Off the board (onto the picked element's panel, say), nothing of it is pointed at.
                      asking.current++
                      setHover(was => (was?.file === where.file ? null : was))
                    }}
                    onDoubleClick={event => {
                      rest(null)
                      // Select types over the words double-clicked; any other tool hands the board over, to be used.
                      if (byHand) void pickAt(where.file, local(event), true)
                      else setEntered(where.file)
                    }}
                    onPointerDown={onCoverDown(where.file)}
                    onPointerMove={onCoverMove(where.file)}
                    onPointerUp={onCoverUp(where.file)}
                    className={cn(
                      'absolute ring-1 ring-hairline',
                      isPicked && 'ring-2 ring-success',
                      where.file === writing && 'ring-2 ring-info',
                      picked?.file === where.file && !picked.element && 'ring-2 ring-info',
                      inUse && 'pointer-events-none',
                      inUse && !played && 'ring-2 ring-primary',
                      typing === where.file && 'pointer-events-none',
                      hover?.control && hover.file === where.file && 'cursor-pointer',
                      (drawing || tool === 'comment') && 'cursor-crosshair',
                      tool === 'sticky' && 'cursor-copy',
                    )}
                    style={{ left: where.left, top: where.top, width, height }}
                  />
                }
              />
              <DropdownMenuContent className="min-w-48" finalFocus={false}>
                {pageBoard ? !pages && <DropdownMenuItem onClick={() => showAlone(undefined)}>Back to all boards</DropdownMenuItem> : <DropdownMenuItem onClick={() => showAlone(where.file)}>Open alone</DropdownMenuItem>}
                {!inUse && <DropdownMenuItem onClick={() => setEntered(where.file)}>Use the board</DropdownMenuItem>}
                <DropdownMenuItem onClick={() => copyLink(where.file)}>Copy link to this board</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => copyAsPng(where.file)}>Copy as PNG</DropdownMenuItem>
                <DropdownMenuItem onClick={() => downloadPng(where.file)}>Download PNG</DropdownMenuItem>
                <DropdownMenuItem onClick={() => copyAsHtml(where.file)}>Copy as HTML</DropdownMenuItem>
                {onBoards && (
                  <>
                    <DropdownMenuSeparator />
                    {/* Once the menu is closed and has given the keyboard back: the title's field takes it then, and keeps it. */}
                    <DropdownMenuItem onClick={() => setTimeout(() => setRenaming(where.file))}>
                      Rename
                      <MenuKey>F2</MenuKey>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => duplicateBoard(where.file)}>
                      Duplicate
                      <MenuKey>{withMod('D')}</MenuKey>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => deleteBoard(where.file)} className="text-destructive">
                      Delete
                      <MenuKey>{DELETE_KEY}</MenuKey>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </ContextMenu>
          </Fragment>
        )
      })}
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
        {canvas && marksOver(canvas)}
        {placed.map(marksOver)}
      </svg>
      {hover && !hover.control && !(picked?.element && picked.file === hover.file && picked.element.selector === hover.element.selector) && outline(hover.file, hover.element, 'hover')}
      {picked?.element && outline(picked.file, picked.element, 'picked')}
      {placing?.line && lineAt(placing.file, placing.line)}
      {selectedMarks()}
      {onSend && !draft && selectionBar()}
      {pinsShown.groups.map(group =>
        group.length === 1 ? (
          <Pin
            key={group[0]!.id}
            comment={comments.find(comment => comment.id === group[0]!.id)!}
            design={design}
            people={people}
            at={[group[0]!.x, group[0]!.y]}
            index={comments.findIndex(comment => comment.id === group[0]!.id) + 1}
            focused={group[0]!.id === focused}
            onClick={() => {
              ownPin.current = group[0]!.id
              onFocus?.(group[0]!.id === focused ? undefined : group[0]!.id)
            }}
            onPointed={pointed => setPinLit(was => (pointed ? group[0]!.id : was === group[0]!.id ? undefined : was))}
          />
        ) : (
          <button
            key={group.map(pin => pin.id).join()}
            type="button"
            data-canvas-tools
            data-pins={group.map(pin => pin.id).join(' ')}
            aria-label={`${group.length} comments here: show them`}
            onClick={() => {
              // Zoomed in on them, they stand apart; on a page, which has no zoom, the first opens.
              if (view && !pageBoard) setView(zoomAt(view, group[0]!.x, group[0]!.y, 2))
              else onFocus?.(group[0]!.id)
            }}
            className="absolute flex size-7 -translate-y-full items-center justify-center rounded-[14px_14px_14px_3px] bg-foreground text-xs font-semibold text-background shadow-md ring-2 ring-background"
            style={{ left: group[0]!.x, top: group[0]!.y }}
          >
            {group.length}
          </button>
        ),
      )}
      {/* What is out of the view, at the canvas's top: the boards that came, and the comments. */}
      {(arrivedAway.length > 0 || pinsShown.away.length > 0) && (
        <div data-canvas-tools className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2">
          {arrivedAway.length > 0 && (
            <NewBoardsPill
              count={arrivedAway.length}
              way={wayTo(boundsOf(arrivedAway), view!, size.w, size.h)}
              onGo={() => {
                setView(fitView(boundsOf(arrivedAway), size.w, size.h, 1, FIT_ROOM))
                arrivals.seen(arrivals.fresh)
              }}
              onDismiss={() => arrivals.seen(arrivals.fresh)}
            />
          )}
          {pinsShown.away.length > 0 && (
            <button type="button" onClick={() => onFocus?.(pinsShown.away[0])} className={cn(PILL, 'focus-ring gap-1.5 py-1 pr-3 pl-2 whitespace-nowrap hover:bg-accent')}>
              More comments <span className="rounded-full bg-foreground px-1.5 text-[11px] font-semibold text-background tabular-nums">{pinsShown.away.length}</span>
            </button>
          )}
        </div>
      )}
      {/* While it pans, nothing under the pointer is a frame's: the drag goes on over every board. */}
      {panning && <div data-pan-cover className="absolute inset-0" />}
      {room?.others.map(present => {
        const pointer = present.pointer
        const where = pointer && whereOf(pointer.file)
        if (!pointer || !where) return null
        const [x, y] = toScreen(where, pointer.at)
        return x < 0 || y < 0 || x > size.w || y > size.h ? null : <LiveCursor key={present.id} present={present} x={x} y={y} />
      })}
      {followed !== undefined && following && (
        <>
          <div data-following aria-hidden className="pointer-events-none absolute inset-0 z-30 ring-2 ring-[#e8590c] ring-inset" />
          <div role="status" data-canvas-tools className="absolute left-2 z-30 flex items-center gap-1.5 rounded-md bg-[#e8590c] py-0.5 pr-1 pl-2 text-xs font-medium text-white shadow-sm" style={{ top: pageBoard ? ALONE_BAR_H + 8 : 8 }}>
            <span className="max-w-72 truncate">Following {followed}</span>
            <button type="button" onClick={() => setFollowing(false)} className="focus-ring rounded-sm px-1 hover:bg-white/20">
              Stop
            </button>
          </div>
        </>
      )}
      {working && <AgentCursor name={working.name} x={working.x} y={working.y} />}
      {draft && (
        <CommentBox
          key={`${draft.file ?? ''}:${draft.at.join()}:${draft.element?.selector ?? ''}`}
          me={{ name: people.me?.name ?? 'You', picture: people.me?.avatar }}
          {...draftAt(draft)}
          reach={reach}
          ask={draft.ask}
          canAsk={draft.file !== undefined}
          onSend={send}
          onClose={closeDraft}
        />
      )}
      {focusedComment && threadAt(focusedComment) && (
        <Thread
          key={focusedComment.id}
          comment={focusedComment}
          people={people}
          style={threadAt(focusedComment)!}
          onReply={onReply && (text => onReply(focusedComment.id, text))}
          onClose={() => onFocus?.(undefined)}
          presses={presses?.(focusedComment.id)}
          working={work?.name}
          unsent={unsent}
        />
      )}
      {(landed.length > 0 || hint !== null || work || askOpen) && (
        <div ref={footRef} data-canvas-tools className={cn('pointer-events-none absolute left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-1.5 *:pointer-events-auto', drawing ? 'bottom-28' : 'bottom-16')}>
          <Landed asks={landed} presses={presses} onRead={id => onFocus?.(id)} onGone={dismiss} />
          {work && <Thinking work={work} onRefused={setHint} />}
          {hint !== null && (
            <p role="status" className="max-w-[calc(100vw-2rem)] rounded-md bg-foreground px-3 py-1.5 text-xs text-background shadow-md">
              {hint}
            </p>
          )}
          {askOpen && (
            <AskBar
              about={askAbout()?.label}
              pointing={pointing}
              reach={reach}
              asks={designAsks(comments)}
              work={work}
              presses={presses}
              onPoint={() => {
                // Pointing again lets go of what was pointed at; pressed while pointing, it stops.
                setSelectedMark(null)
                setPicked(null)
                setTool('select')
                setPointing(!pointing)
              }}
              onClear={() => {
                setPointing(false)
                setSelectedMark(null)
                setPicked(null)
              }}
              onSend={sendAsk}
              onOpen={id => onFocus?.(id)}
              onAgain={onReply && ((id, text) => void onReply(id, text))}
              onClose={closeAsk}
              unsent={unsent}
            />
          )}
        </div>
      )}
      {byHand && panelOpen && picked?.element && picked.hand && (
        <HandPanel what={picked.element.label} hand={picked.hand} side={panelSide(picked.file, picked.at)} onStyle={css => void restyle(css)} onLayer={path => void pickPath(picked.file, path)} onClose={() => setPanelOpen(false)} />
      )}
      {pageBoard && (
        <AloneBar
          boards={design.boards}
          board={pageBoard}
          size={sized}
          playing={played}
          onBoard={showAlone}
          onSize={sizeAlone}
          onPlay={() => (played ? setPlaying(undefined) : play(pageBoard.file, 'alone'))}
          onRestart={restart}
          {...(pages ? {} : { onBack: () => showAlone(undefined) })}
        />
      )}
      {design.boards.length === 0 && onFirstBoard && <FirstBoard onPick={onFirstBoard} />}
      {(view || pageBoard) &&
        (onSend ? (
          <>
            {drawing && <ToolOptions colour={colour} onColour={setColour} width={width} onWidth={setWidth} style={dash} onStyle={setDash} />}
            <Toolbar tool={tool} lastShape={lastShape} onTool={chooseTool} onAsk={() => (askOpen ? closeAsk() : setAskOpen(true))} asking={askOpen} compact={compact} pageView={pageBoard !== undefined} play={played} zoom={zoom || undefined} />
          </>
        ) : (
          zoom && (
            <div data-canvas-tools className="absolute bottom-4 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline">
              {zoom}
            </div>
          )
        ))}
    </div>
    </BoardLinksContext.Provider>
    </FocusHome>
  )
}

/** A comment's pin: its writer's picture, else the first letter of their name; a dot while an answer is owed; faded once resolved. The pointer on it, a small card: who wrote it and when, its words, how many replies. */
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
  // Whether the pointer rests on it. An open thread already says what the card would: no card over it.
  const [pointed, setPointed] = useState(false)
  return (
    <HoverCard open={pointed && !focused} onOpenChange={setPointed}>
      <HoverCardTrigger
        render={
          <button
            type="button"
            data-canvas-tools
            data-pin={comment.id}
            data-owed={owed(comment)}
            data-resolved={comment.resolved !== undefined}
            aria-label={`Comment ${index}: ${comment.text.slice(0, 60)}`}
            onClick={onClick}
            onPointerEnter={() => onPointed(true)}
            onPointerLeave={() => onPointed(false)}
            className={cn('absolute -translate-y-full rounded-[14px_14px_14px_3px] bg-background p-0.5 shadow-md transition-transform', comment.resolved && 'opacity-60', focused && 'scale-110 ring-2 ring-info')}
            style={{ left: at[0], top: at[1] }}
          />
        }
      >
        <WriterMark name={comment.by.name} picture={pictureOf(people, comment.by)} className={cn('rounded-[12px_12px_12px_2px]', comment.kind === 'note' && 'bg-amber-300 text-amber-950')} />
        {owed(comment) && <span aria-hidden className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-warning ring-2 ring-background" />}
      </HoverCardTrigger>
      <HoverCardContent side="right" align="start" sideOffset={10} className="w-72 p-3">
        <CommentRow comment={comment} design={design} people={people} />
      </HoverCardContent>
    </HoverCard>
  )
}

/** A mark drawn solid. */
function solid(mark: Mark): Mark {
  const { style: _dashed, ...rest } = mark
  return rest
}

function Press({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} />}>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** A small press over a board the pointer is on. */
/** The agent at work on the design's asks, said over the toolbar: "Thinking…", and Stop, which ends the turn it is in. */
function Thinking({ work, onRefused }: { work: AskWork; onRefused: (why: string) => void }) {
  const [stopping, setStopping] = useState(false)
  const stop = () => {
    setStopping(true)
    void work
      .stop()
      .then(
        done => !done.ok && onRefused(done.error),
        (err: unknown) => onRefused(err instanceof Error ? err.message : String(err)),
      )
      .finally(() => setStopping(false))
  }
  return (
    <div data-thinking role="status" aria-label={`${workerNamed(work.name)} is working on a request`} onPointerDown={event => event.stopPropagation()} className="flex items-center gap-2 rounded-full bg-card py-1 pr-1 pl-3 text-xs shadow-md ring-1 ring-hairline">
      <Sparkles aria-hidden className="size-3.5 animate-pulse text-muted-foreground" />
      <span className="text-shimmer">Thinking…</span>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Stop" disabled={stopping} onClick={stop} className="size-6 rounded-full" />}>
          <Square aria-hidden className="size-3 fill-current" />
        </TooltipTrigger>
        <TooltipContent>Stop the agent</TooltipContent>
      </Tooltip>
    </div>
  )
}

/** The key that does what a menu's item does, at the item's right. */
const MenuKey = ({ children }: { children: ReactNode }) => <kbd className="ml-auto pl-6 font-sans text-xs text-muted-foreground">{children}</kbd>

function BoardPress({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<button type="button" aria-label={label} onClick={onClick} className="focus-ring flex size-5 items-center justify-center rounded-sm bg-card text-muted-foreground shadow-sm ring-1 ring-hairline hover:text-foreground" />}>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
