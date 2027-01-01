import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react'
import { glide } from '../lib/glide.js'
import { useMessageScroller } from './ui/message-scroller.js'

// How the chat scrolls, beside what the scroller does itself: it follows the agent's words until
// the person scrolls away, keeps the reader's place as lines land above or the room under the rows
// changes, and reads the lines before the first one shown as the reader nears it.

/** Says when the chat may glide: while the agent works, from the frame after the chat opened at its place. */
export function Glide({ working, onGlide }: { working: boolean; onGlide: (glide: boolean) => void }) {
  useEffect(() => {
    if (!working) return onGlide(false)
    const frame = requestAnimationFrame(() => onGlide(true))
    return () => cancelAnimationFrame(frame)
  }, [working, onGlide])
  return null
}

/** How near its end a chat counts as being at it, in pixels: the scroller's own measure. */
const AT_END = 8

// The room the log's scroller keeps for a scroll bar on its right, written on it as `--log-gutter`:
// none where the scroll bar lies over the content (a phone's, a Mac's), its width where it takes
// room of its own, shown or not. Read again as the scroller changes its size.
export function useGutterRead(viewport: RefObject<HTMLDivElement | null>, on: boolean): void {
  useLayoutEffect(() => {
    const view = viewport.current
    if (!on || !view) return
    const read = () => view.style.setProperty('--log-gutter', `${view.offsetWidth - view.clientWidth}px`)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(view)
    return () => observer.disconnect()
  }, [viewport, on])
}

// The room the log's rows have got smaller: the message box's bar grew over the log's end (a
// question opened over it, the agent's work came in), or the view itself got shorter (the top
// bar's details opened, a notice came under it). A log that was at its end stays at it. The
// scroller does this itself only for a log that follows its end, and a frame late. A log left at
// its end, an ended agent's, it leaves where it was, its last rows under the bar. Done as the room
// at the list's end or the view changes its size, before the frame is drawn.
export function useEndKept(viewport: RefObject<HTMLDivElement | null>, endRoom: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const view = viewport.current
    const room = endRoom.current
    if (!view || !room || typeof ResizeObserver === 'undefined') return
    // What the rows have of the view: its height, less the room the bar takes at the end.
    const left = () => view.clientHeight - room.getBoundingClientRect().height
    let was = left()
    const observer = new ResizeObserver(() => {
      const lost = was - left()
      was -= lost
      // A bar that got shorter, a view that got taller: nothing to keep.
      if (lost <= 0) return
      if (view.scrollHeight - view.scrollTop - view.clientHeight - lost <= AT_END) view.scrollTop = view.scrollHeight
    })
    observer.observe(room)
    observer.observe(view)
    return () => observer.disconnect()
  }, [viewport, endRoom])
}

/** The keys that scroll a focused scroll box: a key among them is the person scrolling. */
export const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp', ' '])

/**
 * The chat follows what the agent writes for as long as the person has not scrolled away from its
 * end, and only the person stops it: a wheel, a touch, a scrolling key, a drag of the scroll bar that
 * leaves the end, or text they select or the middle button taking the page up.
 * Content that grows never does. The scroller's own following rested on
 * the page's state of the session and on which way the last scroll went, and an answer streaming in
 * pieces faster than it caught up stopped it: the page stood still, the rest of the answer below
 * the fold, and its arrow hidden, as the scroller still took itself to be following. Here every
 * growth of the chat while it follows brings its end back into view (gliding, while the agent works).
 * Scrolled away, the scroller saw the same press, and its "Jump to latest" shows. An agent that goes
 * again by itself (the scheduler, another person) leaves a reader elsewhere where they are; a message
 * sent (`sent` counts those not yet read back as their own prompt lines) takes the chat to its end.
 * A question taller than the view (several asked at once, #3223) is shown from its top, not its end,
 * and the chat stands still while it is answered: a pick changes its card, which is no word of the
 * agent's. Only what changes above it, such as the line of the agent's work going as the agent waits,
 * brings the chat to its top again, until the person scrolls or puts the keyboard in the chat. Once it is
 * answered, the chat follows again.
 */
export function KeepFollowing({ viewport, stick, sent, settling = false, question, keyed }: { viewport: RefObject<HTMLDivElement | null>; stick: boolean; sent: number; /** The chat opened at its end and its texts are not drawn yet: it stays at its end until they are. */ settling?: boolean; /** The row of the question the chat waits on, once its card is drawn. */ question?: string | undefined; /** Set to what a scrolling key pressed in the chat tells it (the scroll box's own `onKeyDown`). */ keyed: MutableRefObject<(() => void) | null> }) {
  // A chat that opens following its end follows it, and so does one whose agent goes again; one
  // opened elsewhere (an ended session's last reply) waits for the person to reach the end. The page's
  // state of the session going quiet for a moment, mid-answer, stops nothing: only the person does.
  const following = useRef(stick || settling)
  // Where the chat last stood once scrolled: rows that land under its end leave it "at its end".
  const atEnd = useRef(true)
  const sticks = useRef(stick)
  sticks.current = stick
  const { scrollToMessage, scrollToEnd } = useMessageScroller()
  const sentBefore = useRef(sent)
  useLayoutEffect(() => {
    if (sent > sentBefore.current) {
      following.current = true
      scrollToEnd({ behavior: glide() })
    }
    sentBefore.current = sent
  }, [sent, scrollToEnd])
  // It stands still for the question it shows from its top.
  const held = useRef(false)
  // The question the chat was brought to, and how far down the chat its top was then; none once the person took over.
  const shown = useRef<{ question: string; top: number } | undefined>(undefined)
  useEffect(() => {
    if (stick && !held.current && atEnd.current) following.current = true
  }, [stick])
  useLayoutEffect(() => {
    if (question === undefined) {
      if (held.current) following.current = true
      held.current = false
      shown.current = undefined
      return
    }
    const top = topInChat(viewport.current, question)
    if (top === undefined || !following.current || !tallerThanView(viewport.current, question)) return
    held.current = true
    shown.current = { question, top }
    following.current = false
    scrollToMessage(question, { align: 'start' })
  }, [question, viewport, scrollToMessage])
  // An ended session's chat opens at its end, and on a slow page before the plugins that draw its
  // messages are in: the rows come up with no words, then grow by them, and the chat, which follows
  // nothing, was left short of its end by what they grew. Until they are drawn it stays at its end,
  // unless the person scrolled away; then it follows nothing again.
  const settled = useRef(!settling)
  useLayoutEffect(() => {
    if (settling || settled.current) return
    settled.current = true
    const view = viewport.current
    if (view && following.current) view.scrollTop = view.scrollHeight
    if (!stick) following.current = false
  }, [settling, stick, viewport])
  useEffect(() => {
    const view = viewport.current
    if (!view || typeof ResizeObserver === 'undefined') return
    const gap = () => view.scrollHeight - view.scrollTop - view.clientHeight
    // The person's own scrolling: a wheel, a touch or a key for a moment, the scroll bar while it is held.
    let byHandUntil = 0
    let dragging = false
    // What moves the page for the person with no wheel or key: text they select past its edge, the middle
    // button. The page may glide down under a click, so only a move up is theirs.
    let mayMove = false
    let was = view.scrollTop
    // From then on the question is not brought back to its top.
    const takenOver = () => void (shown.current = undefined)
    const byHand = () => {
      byHandUntil = Date.now() + 1000
      takenOver()
      // At the end already, brought there by "Jump to latest": a wheel turned on there scrolls nothing, and leaves nothing.
      if (sticks.current && gap() <= AT_END) following.current = true
    }
    keyed.current = byHand
    // A press on the scroll box itself, not on a row in it, is a press on its bar.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === view) dragging = true
      mayMove = true
    }
    const onPointerUp = (event: PointerEvent) => {
      dragging = false
      // The middle button scrolls on after it is let go.
      if (event.button !== 1) mayMove = false
    }
    const onScroll = () => {
      const up = view.scrollTop < was - 1
      was = view.scrollTop
      atEnd.current = gap() <= AT_END
      // Said as a wheel, which the scroller stops at too.
      if (mayMove && up) view.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
      if (dragging || Date.now() <= byHandUntil) following.current = gap() <= AT_END
    }
    const follow = () => {
      if (following.current && gap() > 1) view.scrollTop = view.scrollHeight
      const at = shown.current
      const top = at && topInChat(view, at.question)
      if (!at || top === undefined || Math.abs(top - at.top) < 1) return
      at.top = top
      scrollToMessage(at.question, { align: 'start' })
    }
    const grows = new ResizeObserver(follow)
    grows.observe(view)
    for (const child of view.children) grows.observe(child)
    // A row added or taken out changes the content's height, which the observer above sees; a new
    // content element (none here) would not be observed, so the list of children is watched too.
    const rows = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(follow)
    rows?.observe(view, { childList: true, subtree: true, characterData: true })
    view.addEventListener('wheel', byHand, { passive: true })
    view.addEventListener('touchmove', byHand, { passive: true })
    view.addEventListener('pointerdown', onPointerDown)
    view.addEventListener('focusin', takenOver)
    window.addEventListener('pointerup', onPointerUp)
    view.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      grows.disconnect()
      rows?.disconnect()
      view.removeEventListener('wheel', byHand)
      view.removeEventListener('touchmove', byHand)
      keyed.current = null
      view.removeEventListener('pointerdown', onPointerDown)
      view.removeEventListener('focusin', takenOver)
      window.removeEventListener('pointerup', onPointerUp)
      view.removeEventListener('scroll', onScroll)
    }
  }, [viewport, keyed, scrollToMessage])
  return null
}

/**
 * Rows that land above the ones shown (the lines before them, read on a scroll up) leave the
 * reader's place as it is: the first row in sight is where it was. Read off that row before the
 * rows land and after, whatever else moved the chat meanwhile: a browser that anchors its scroll
 * has already kept the place, another has not, and the scroller's own keeping glided there while
 * the agent worked (the chat scrolls smoothly then), the next batch read on the way.
 */
export function usePlaceKept(viewport: RefObject<HTMLDivElement | null>, from: number): void {
  const kept = useRef<{ from: number; row?: Element; top?: number }>({ from })
  // Drawn again for lines that start earlier: the page is still as it was before them.
  if (kept.current.from !== from) {
    const view = viewport.current
    const edge = view?.getBoundingClientRect().top ?? 0
    const rows = [...(view?.querySelectorAll('[data-message-id]') ?? [])]
    const row = rows.find(each => each.getBoundingClientRect().bottom > edge) ?? rows[0]
    if (row) kept.current = { from: kept.current.from, row, top: row.getBoundingClientRect().top }
  }
  useLayoutEffect(() => {
    const { row, top } = kept.current
    kept.current = { from }
    const view = viewport.current
    if (!view || !row || top === undefined || !row.isConnected) return
    const moved = row.getBoundingClientRect().top - top
    if (Math.abs(moved) < 1) return
    const behavior = view.style.scrollBehavior
    view.style.scrollBehavior = 'auto'
    view.scrollTop += moved
    view.style.scrollBehavior = behavior
  }, [viewport, from])
}

/**
 * How near the first line shown the reader is, in screens of the chat, when the lines before it are read: a few
 * screens ahead, so a batch (2,000 to 3,500px, read in under half a second) has landed above the reader before a
 * scroll up gets there. At 600px a wheel turned on reached the top, stopped dead, and waited for it, at every batch.
 */
const SCREENS_AHEAD = 3
/** The same, in pixels, at the least: a chat in a short pane still reads ahead. */
const NEAR_TOP_MIN_PX = 2000

/**
 * Reads the lines before the first one shown as the reader nears it, a few screens ahead, as they scroll up; and
 * while the chat does not fill its view, which no scroll up can reach the top of, once it stands where it opens and
 * each time a batch has landed. Only the reader's own way up reads ahead: a long session's turns are folded to a line
 * each, so a chat that opened within a few screens of its top read batch after batch, its whole log (1.3 MB, twelve
 * reads in a row) before anyone scrolled. Once they scroll up, each batch that lands with them still near the top
 * reads the next, as a wheel turned at the very top moves nothing and says nothing; rows put above them move their
 * place down, never up, and once that is out of reach they scroll up again first. With the log's first line shown
 * there is nothing before it, and nothing is read. The reader's place is kept as the rows land above it
 * ({@link usePlaceKept}).
 */
export function OlderLines({ viewport, from, loading, onOlder }: { viewport: RefObject<HTMLDivElement | null>; from: number; loading: boolean; onOlder: () => void }) {
  const ask = useRef(onOlder)
  ask.current = onOlder
  // The reader scrolled up, and has not left the reach of the top since.
  const goingUp = useRef(false)
  useEffect(() => {
    const view = viewport.current
    if (!view || loading) return
    const near = () => view.scrollTop <= Math.max(NEAR_TOP_MIN_PX, view.clientHeight * SCREENS_AHEAD)
    // Where the reader stood at the last scroll: one that goes up from there is theirs.
    let was = view.scrollTop
    const onScroll = () => {
      const up = view.scrollTop < was
      was = view.scrollTop
      if (!near()) goingUp.current = false
      else if (up) {
        goingUp.current = true
        ask.current()
      }
    }
    view.addEventListener('scroll', onScroll, { passive: true })
    // Two frames on: the scroller has put the chat at its place, or the rows that landed under the reader's.
    let frame = requestAnimationFrame(
      () =>
        (frame = requestAnimationFrame(() => {
          was = view.scrollTop
          if (view.scrollHeight <= view.clientHeight || (goingUp.current && near())) ask.current()
        })),
    )
    return () => {
      view.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [viewport, from, loading])
  return null
}

/** How far down the chat a message's top is, wherever the chat is scrolled; undefined for one it does not show. */
function topInChat(view: HTMLElement | null, messageId: string): number | undefined {
  const row = [...(view?.querySelectorAll<HTMLElement>('[data-message-id]') ?? [])].find(el => el.dataset['messageId'] === messageId)
  if (!view || !row) return undefined
  return row.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop
}

/** Whether a message and what follows it are taller than the view, so that the chat's end leaves its top out of sight. */
function tallerThanView(view: HTMLElement | null, messageId: string): boolean {
  const top = topInChat(view, messageId)
  return view !== null && top !== undefined && view.scrollHeight - top > view.clientHeight
}

// Opens the chat at the top of a reply when the reply and what follows it are taller than the view.
export function OpenAtReply({ messageId, viewport }: { messageId: string; viewport: RefObject<HTMLDivElement | null> }) {
  const { scrollToMessage } = useMessageScroller()
  useLayoutEffect(() => {
    if (tallerThanView(viewport.current, messageId)) scrollToMessage(messageId, { align: 'start' })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
