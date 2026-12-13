import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Loader2 } from 'lucide-react'
import { cn, useModuleHost } from '@openagt/ui/module'
import { boardSays, withBridge, type BoardSays, type CanvasAsks, type Hand, type PickedElement, type Rect } from '../src/bridge.js'
import type { Board } from '../src/design.js'
import { useBoardHtml, type BoardAt } from './lib/client.js'

/** An element as a board answers it: what it is, what editing it by hand needs (none where it cannot be edited), whether its words are to be typed over now, and whether it is a control of the board's own, which a click presses. */
export interface Answered {
  element: PickedElement
  hand?: Hand
  edit?: true
  control?: true
}

/**
 * A board this page changed by hand: its frame shows the changes already, as the board itself made
 * them. `marks` are the marks its file had, one after the other, from the one the page had read
 * when the first edit was made to the one each edit left; `writing`, an edit is being written now.
 */
export interface OwnEdits {
  writing: boolean
  marks: readonly string[]
}

/** What the canvas asks one board through its bridge (`../src/bridge.ts`). */
export interface BoardLink {
  /** The innermost element at a point of the board's window, in its pixels; null where there is none, or the board does not answer. */
  elementAt(x: number, y: number): Promise<PickedElement | null>
  /** The innermost element at a point, with what editing it by hand needs. `edit`, a double click: its words, if it holds a line of words, are to be typed over. `press`, a click: a control of the board's own is pressed, as in its page. */
  pickAt(x: number, y: number, how?: 'edit' | 'press'): Promise<Answered | null>
  /** The element at a path, as it is now. */
  element(path: number[]): Promise<Answered | null>
  /** Let the words of the element at a path be typed over, in place, from a point of the board's window if one is said (the word double-clicked): the board says `words` once the person is done. */
  typeWords(path: number[], at?: readonly [number, number]): void
  /** Set the own CSS of the element at a path, and answer it as it is then. */
  style(path: number[], css: string): Promise<Answered | null>
  /** Set what the element at a path holds to a line of words, as it was typed over before or after: the element as it is then. */
  line(path: number[], html: string): Promise<Answered | null>
  /** Set the address of the link at a path, and answer it as it is then. */
  link(path: number[], href: string): Promise<Answered | null>
  /** Where the element at a path would go among its siblings, dropped at a point: its place, and the line to draw there. */
  place(path: number[], x: number, y: number): Promise<{ to: number; line: Rect | null } | null>
  /** Move the element at a path to a place among its siblings, and answer it where it is then. */
  move(path: number[], to: number): Promise<Answered | null>
  /** Scroll the board's page: a page board under a cover gets the wheel this way. */
  scrollBy(dx: number, dy: number): void
}

/** How long a board has to say which element is at a point. */
const ASK_MS = 1_000

/**
 * One board's HTML, drawn in a sandboxed frame: an agent wrote it, so it runs as a page of no
 * origin (`allow-scripts` alone, never `allow-same-origin`), and reaches neither the dashboard nor
 * its cookies. Its scripts run, so it holds controls of its own; the bridge put in it first starts
 * it in `state`, and tells `onSays` what it says (its state, its size, its scroll). A fixed board
 * is drawn at its own size; a page board at the size it is given (`style`). A board not written yet
 * is its place, saying so, or that it is being written. A board the person changed by hand shows the
 * change already: it is not drawn again for the file as it was just written (`own`).
 *
 * The frame shows its board and nothing else. The bridge keeps a link pressed from taking it
 * elsewhere; a script of the board's that sets its address still can, and the frame is then drawn
 * again. Escape pressed in the board is passed on as pressed on the frame: the page's keys again.
 */
export function BoardFrame({
  board,
  at,
  writing = false,
  state,
  onSays,
  link,
  own,
  style,
  className,
}: {
  board: Board
  at: BoardAt
  /** Its session is writing it now. */
  writing?: boolean
  /** The state it starts in: a new one starts it again. */
  state?: string | undefined
  onSays?: (says: BoardSays) => void
  /** Hands over the board's link once it is drawn, and null once it is gone. */
  link?: (link: BoardLink | null) => void
  /** This page's own edits of the board by hand: while its file is as one of them left it, the frame shows that already, and is not drawn again. */
  own?: OwnEdits | undefined
  style?: CSSProperties
  className?: string
}) {
  const host = useModuleHost()
  const html = useBoardHtml(host, at)
  const frame = useRef<HTMLIFrameElement>(null)
  const said = useRef(onSays)
  said.current = onSays
  const fresh = useMemo(() => (typeof html === 'string' ? withBridge(html, state) : undefined), [html, state])
  // What the frame was last given, and for which state: kept while the file is as this page's own edits left it.
  const drawn = useRef<{ srcDoc: string | undefined; state: string | undefined }>({ srcDoc: undefined, state })
  const held = own !== undefined && (own.writing || (at.stamp !== undefined && own.marks.includes(at.stamp)))
  const srcDoc = held && drawn.current.srcDoc !== undefined && drawn.current.state === state ? drawn.current.srcDoc : fresh
  drawn.current = { srcDoc, state }
  const size = style ?? { width: board.w, height: board.h }
  // A frame loads once for the page it is given. A load after that is its page gone elsewhere, where
  // there is no bridge and no board: it is drawn again, a new frame.
  const [again, setAgain] = useState(0)
  const loaded = useRef<string | undefined>(undefined)
  const onLoad = () => {
    if (loaded.current !== srcDoc) return void (loaded.current = srcDoc)
    loaded.current = undefined
    setAgain(times => times + 1)
  }

  useEffect(() => {
    if (srcDoc === undefined) return
    const asked = new Map<number, (says: BoardSays | null) => void>()
    let next = 0
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      const says = boardSays(event.data)
      if (!says) return
      if (says.designs === 'at' || says.designs === 'place') {
        asked.get(says.ask)?.(says)
        asked.delete(says.ask)
      } else if (says.designs === 'escape') {
        // A key pressed in a frame never comes out of it: the keyboard is the page's again, and Escape is pressed on the frame, for whoever listens to the page's keys.
        frame.current.blur()
        frame.current.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      } else said.current?.(says)
    }
    window.addEventListener('message', onMessage)
    const post = (message: CanvasAsks) => frame.current?.contentWindow?.postMessage(message, '*')
    /** Ask the board, and wait for its answer a moment: null when it gives none. */
    const ask = (message: (ask: number) => CanvasAsks): Promise<BoardSays | null> =>
      new Promise(resolve => {
        const id = ++next
        asked.set(id, resolve)
        post(message(id))
        setTimeout(() => asked.delete(id) && resolve(null), ASK_MS)
      })
    const answered = (says: BoardSays | null): Answered | null =>
      says?.designs === 'at' && says.element ? { element: says.element, ...(says.hand ? { hand: says.hand } : {}), ...(says.edit ? { edit: true as const } : {}), ...(says.control ? { control: true as const } : {}) } : null
    link?.({
      elementAt: (x, y) => ask(id => ({ designs: 'at', ask: id, x, y })).then(says => answered(says)?.element ?? null),
      pickAt: (x, y, how) => ask(id => ({ designs: 'at', ask: id, x, y, ...(how ? { [how]: true as const } : {}) })).then(answered),
      element: path => ask(id => ({ designs: 'element', ask: id, path })).then(answered),
      typeWords: (path, at) => {
        // The keys go to the board: a frame is not let take them by itself.
        frame.current?.focus()
        post({ designs: 'words', path, ...(at ? { x: at[0], y: at[1] } : {}) })
      },
      style: (path, css) => ask(id => ({ designs: 'style', ask: id, path, css })).then(answered),
      line: (path, html) => ask(id => ({ designs: 'line', ask: id, path, html })).then(answered),
      link: (path, href) => ask(id => ({ designs: 'link', ask: id, path, href })).then(answered),
      place: (path, x, y) => ask(id => ({ designs: 'place', ask: id, path, x, y })).then(says => (says?.designs === 'place' ? { to: says.to, line: says.line } : null)),
      move: (path, to) => ask(id => ({ designs: 'move', ask: id, path, to })).then(answered),
      scrollBy: (dx, dy) => post({ designs: 'scroll-by', dx, dy }),
    })
    return () => {
      window.removeEventListener('message', onMessage)
      link?.(null)
    }
    // `link` is the caller's, the same for the board's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcDoc])

  if (srcDoc === undefined)
    return (
      <div style={size} className={cn('flex items-center justify-center bg-card text-muted-foreground', className)}>
        {at.stamp === undefined && (
          <span className="flex items-center gap-2" style={{ fontSize: Math.max(14, board.w / 40) }}>
            {writing && <Loader2 aria-hidden className="animate-spin" style={{ width: '1em', height: '1em' }} />}
            {writing ? 'Writing…' : 'Not written yet'}
          </span>
        )}
      </div>
    )
  return <iframe key={again} ref={frame} title={board.title} sandbox="allow-scripts" srcDoc={srcDoc} loading="lazy" onLoad={onLoad} style={size} className={cn('block border-0 bg-white', className)} />
}
