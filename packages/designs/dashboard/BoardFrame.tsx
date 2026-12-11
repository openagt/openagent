import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { Loader2 } from 'lucide-react'
import { cn, useModuleHost } from '@openagt/ui/module'
import { boardSays, withBridge, type BoardSays, type PickedElement } from '../src/bridge.js'
import type { Board } from '../src/design.js'
import { useBoardHtml, type BoardAt } from './lib/client.js'

/** What the canvas asks one board through its bridge (`../src/bridge.ts`). */
export interface BoardLink {
  /** The element at a point of the board's window, in its pixels; null where there is none, or the board does not answer. */
  elementAt(x: number, y: number): Promise<PickedElement | null>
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
 * is its place, saying so, or that it is being written.
 */
export function BoardFrame({
  board,
  at,
  writing = false,
  state,
  onSays,
  link,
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
  style?: CSSProperties
  className?: string
}) {
  const host = useModuleHost()
  const html = useBoardHtml(host, at)
  const frame = useRef<HTMLIFrameElement>(null)
  const said = useRef(onSays)
  said.current = onSays
  const srcDoc = useMemo(() => (typeof html === 'string' ? withBridge(html, state) : undefined), [html, state])
  const size = style ?? { width: board.w, height: board.h }

  useEffect(() => {
    if (srcDoc === undefined) return
    const asked = new Map<number, (element: PickedElement | null) => void>()
    let next = 0
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      const says = boardSays(event.data)
      if (!says) return
      if (says.designs === 'at') {
        asked.get(says.ask)?.(says.element)
        asked.delete(says.ask)
      } else said.current?.(says)
    }
    window.addEventListener('message', onMessage)
    const post = (message: object) => frame.current?.contentWindow?.postMessage(message, '*')
    link?.({
      elementAt: (x, y) =>
        new Promise(resolve => {
          const ask = ++next
          asked.set(ask, resolve)
          post({ designs: 'at', ask, x, y })
          setTimeout(() => asked.delete(ask) && resolve(null), ASK_MS)
        }),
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
  return <iframe ref={frame} title={board.title} sandbox="allow-scripts" srcDoc={srcDoc} loading="lazy" style={size} className={cn('block border-0 bg-white', className)} />
}
