import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BoxNotes, ComposerShape } from './Composer.js'
import { TopBar } from './Panes.js'
import { cn } from '../lib/utils.js'

// An agent's page, laid out as Claude Code on the web lays out a session: the chat fills the
// page, its scroll bar at the page's edge from the page's top to its end. The top bar and the
// notices under it (`top`) lie over the chat's start, see-through and blurring what scrolls under
// them, and `bottom`, the message box and what sits on it (the open questions, the agent's work),
// lies over the chat's end. The room the top takes is written on the page as `--chat-top`, and the
// chat's first row starts under it.
//
// The room that bar takes is written on the page as `--chat-bottom`, and the chat keeps its last
// row clear of it (EventList). On a touch screen the bar does not lie over the chat: the chat ends
// where the bar starts (`--chat-bar`), since a phone draws its scroll bar the chat's whole height,
// and under the bar it went behind it. It is written straight to the element as the bar changes its size,
// with no render in between: the chat moves in the same frame as the bar. The bar's height is read
// to the part of a pixel, so its fade starts where it ends. The bar stops short of the scroll bar
// (`--chat-scroll-bar`): its width is read off a probe styled as the chat's scroller is, so the
// bar's sides are the chat's and what is in the chat and the box share both edges. A scroll bar
// that lies over the content (a Mac's) takes none, and the bar went over its end: there the bar
// stops a strip short of the edge (`--chat-edge`), and pads its left as much more, so the message
// box stays centered under the chat. On a touch screen the chat ends above the bar and needs no strip.
//
// The chat's room is a layer of its own (`isolate`): what the dashboard opens over the page (a
// file's preview, from the Files pane) stays over the message box's bar. And what lies over the
// chat is cut at the room's edges: over a bar as tall as the room (a tall question on a short
// window), the bar's fade stays off the top bar.
export function ChatPane({ top, bottom, side, children }: { top: ReactNode; bottom: ReactNode; /** A column beside the chat, under the top bar, which runs over it too: the session's Activity panel. */ side?: ReactNode; children?: ReactNode }) {
  const pane = useRef<HTMLDivElement>(null)
  const topBar = useRef<HTMLDivElement>(null)
  const bottomBar = useRef<HTMLDivElement>(null)
  const probe = useRef<HTMLDivElement>(null)
  const [notes, setNotes] = useState<HTMLDivElement | null>(null)
  const beside = Boolean(side)
  useLayoutEffect(() => {
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
    const read = () => {
      const style = pane.current!.style
      const head = topBar.current!.getBoundingClientRect().height
      // With a column beside it, the bar runs over the chat's scroll bar too: the chat starts under
      // the bar (`--chat-head`), so its bar is never behind it, and its rows need no room of their own.
      style.setProperty('--chat-head', `${head}px`)
      style.setProperty('--chat-top', beside ? '0px' : `${head}px`)
      const bar = bottomBar.current!.getBoundingClientRect().height
      style.setProperty('--chat-bar', `${bar}px`)
      style.setProperty('--chat-bottom', touch ? '0px' : `${bar}px`)
      const scrollBar = probe.current!.offsetWidth - probe.current!.clientWidth
      style.setProperty('--chat-scroll-bar', `${scrollBar}px`)
      // A scroll bar with room of its own is stopped short of exactly; one over the content gets a strip.
      style.setProperty('--chat-edge', `${scrollBar || 12}px`)
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    for (const measured of [topBar, bottomBar, probe]) observer.observe(measured.current!)
    return () => observer.disconnect()
  }, [beside])
  return (
    <div ref={pane} data-testid="chat-pane" className="@container flex min-h-0 flex-1 flex-col">
      <div className="relative isolate flex min-h-0 flex-1 overflow-hidden">
        {/* Over the chat's start, as Claude Code's: what scrolls under it shows through, blurred. It
            stops short of the scroll bar, which is drawn over the whole page's height, the bar's top
            too; only the bar's row, its icons and its line, crosses it, to the panes' edge. */}
        {/* With a column beside the chat the bar runs over both, as Claude Code's over its details.
            What is in it runs to the window's edge either way, over the scroll bar's strip, so its
            icons stand 8 from the edge as Claude Code's, and showing the column moves none. */}
        <div ref={topBar} data-testid="chat-top" className={cn('absolute top-0 left-0 z-20 bg-background/80 backdrop-blur-md', side ? 'right-0' : 'right-(--chat-edge) pointer-coarse:right-(--chat-scroll-bar)')}>
          <div data-testid="chat-top-row" className={side ? undefined : '-mr-(--chat-edge) pointer-coarse:-mr-(--chat-scroll-bar)'}>
            {top}
          </div>
        </div>
        <div className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col pointer-coarse:pb-(--chat-bar)', beside && 'mt-(--chat-head)')}>
        {/* Styled as the chat's scroller is (MessageScrollerViewport): a gutter kept, a thin bar. */}
        <div ref={probe} className="scrollbar-thin scrollbar-gutter-stable invisible absolute h-0 w-8 overflow-y-auto" aria-hidden />
        {children}
        {/* On a window too short for a tall question, the bar scrolls inside itself. */}
        <div ref={bottomBar} data-testid="chat-bottom" className="absolute right-(--chat-edge) bottom-0 left-0 z-10 max-h-full overflow-y-auto bg-background pl-[calc(var(--chat-edge)_-_var(--chat-scroll-bar))] pointer-coarse:right-(--chat-scroll-bar) pointer-coarse:pl-0">
          <BoxNotes.Provider value={notes}>{bottom}</BoxNotes.Provider>
        </div>
        {/* A short fade over the message box, so a row passing out of view is not cut by a straight
            line; none under the top bar, whose line parts the two. It stops short of the scroll bar, and
            of a strip as wide as one where the scroll bar lies over the content and takes no room (a
            Mac's): there the bar would show up faded at its end. */}
        <div className="pointer-events-none absolute right-(--chat-edge) bottom-(--chat-bar) left-0 z-10 h-4 bg-gradient-to-t from-background to-transparent" aria-hidden />
        {/* The box's notes, over the chat right above the bar and on the box's edges: the bar scrolls
            inside itself, which would cut them, and in it they would push the chat's end up. */}
        <div className="pointer-events-none absolute right-(--chat-edge) bottom-(--chat-bar) left-0 z-10 pl-[calc(var(--chat-edge)_-_var(--chat-scroll-bar))] pointer-coarse:right-(--chat-scroll-bar) pointer-coarse:pl-0">
          <div ref={setNotes} data-testid="box-notes" className="pointer-events-auto mx-auto w-full max-w-3xl px-4" />
        </div>
        </div>
        {side && (
          <aside aria-label="Activity panel" className="mt-11 flex w-80 shrink-0 flex-col overflow-y-auto border-l border-border px-4 pt-4 pb-4">
            {side}
          </aside>
        )}
      </div>
    </div>
  )
}

/** A line in the middle of the room the message box leaves: what an agent's page says while it has no chat to show. */
export function ChatNote({ children }: { children: ReactNode }) {
  return <div className="grid flex-1 place-items-center pb-(--chat-bottom) text-sm text-muted-foreground">{children}</div>
}

/** A session's page while the projects are read: its top bar's row, the chat's room, and the box's shape at its foot. */
export function ChatShape() {
  return (
    <ChatPane
      top={
        <TopBar>
          <div className="h-11" />
        </TopBar>
      }
      bottom={
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-4">
          <ComposerShape />
        </div>
      }
    >
      <ChatNote><span role="status">Loading session…</span></ChatNote>
    </ChatPane>
  )
}
