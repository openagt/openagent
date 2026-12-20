import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { formatAge, formatClock } from '../lib/format-date.js'
import { JUMP_OFFSET, RAIL_MIN_ITEMS, currentItem, dashTop, dashesHeight, itemAt, plainText, plainWords, scrolledTo, turnInView, type RailItem } from '../lib/prompt-rail.js'
import { SentBy } from './ChatMessages.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { MENU_SURFACE_CLASS } from './ui/dropdown-menu.js'
import { useMessageScroller } from './ui/message-scroller.js'

// The jump list at the chat's left edge (#2503), as T3 Code's timeline minimap draws it: a dash per
// message the person sent, the ones whose turn is in view a step brighter. The pointer over the
// rail widens its dash and the neighbours less, turns the rail into a solid box, and a card beside it
// says who sent the message and when, the whole message and the start of the agent's answer (#2597);
// a click scrolls the chat to the message. More dashes than the chat is tall scroll under the wheel;
// while nobody is on the rail, it follows the message being read. The arrows over and under
// the rail go to the message before and after the one being read. With the keyboard on it, ↑ and ↓
// go through the messages, Home and End to the first and the last, Enter jumps, Esc closes the
// card. Not on a touch screen (a phone): there is no pointer to hover it with. Where the chat
// leaves room at its left the rail always stands there; in a narrow chat it shows under the pointer.
// A long session's chat opens on its end: the rail names its every message from the start all the
// same, and a jump to one whose row is not read yet reads the lines back to it, then goes there.

/** The room at the chat's left from which the rail always stands, in pixels. */
const STANDING_ROOM = 48
/** Where the rail's box stands from the chat's left edge, with the room for it, and how wide it is. */
const RAIL_LEFT = 24
const RAIL_WIDTH = 40
/** The room the arrows over and under the rail take beside it. */
const ARROWS_REACH = 22
/** How far the card stands from the box, and stays from the chat's top and foot. */
const CARD_GAP = 8
/** A line of the message on the card, and what the card holds besides the message at most, in pixels. */
const CARD_LINE = 20
const CARD_REST = 180

/**
 * Where the rail's box stands and how wide it takes the pointer, for the room at the chat's left: no wider than that
 * room, so the chat's words beside it can be selected, until the pointer or the keyboard is on it (`open`).
 */
function boxAt(room: number, open: boolean): { left: number; width: number } {
  const gutter = Number.isFinite(room) ? Math.max(0, Math.floor(room)) : 0
  const narrow = gutter < RAIL_LEFT + ARROWS_REACH
  if (open) return { left: narrow ? 0 : RAIL_LEFT, width: RAIL_WIDTH }
  return narrow ? { left: 0, width: Math.min(8, gutter) } : { left: RAIL_LEFT, width: Math.min(RAIL_WIDTH, gutter - RAIL_LEFT) }
}

/** Where the chat is read: its view under the page's top bar and above the message box, each as the viewport's scroll padding says it. */
function readArea(view: HTMLElement): { top: number; bottom: number } {
  const style = getComputedStyle(view)
  const top = Number.parseFloat(style.scrollPaddingTop) || 0
  const bottom = Number.parseFloat(style.scrollPaddingBottom) || 0
  return { top, bottom: view.clientHeight - bottom }
}

/** The rows of the items, by their ids, in the chat at `view`. */
function rowsOf(view: HTMLElement, items: readonly RailItem[]): (HTMLElement | null)[] {
  const byId = new Map<string, HTMLElement>()
  for (const row of view.querySelectorAll<HTMLElement>('[data-message-id]')) byId.set(row.dataset['messageId'] ?? '', row)
  return items.map(item => byId.get(item.id) ?? null)
}

export function PromptRail({ items, viewport, byHand, readBack }: {
  items: readonly RailItem[]
  viewport: RefObject<HTMLDivElement | null>
  /** Tells the chat a jump is the person's own scrolling: a chat that follows its end stops following it, as at a wheel. */
  byHand?: (() => void) | undefined
  /** Read the chat's lines back to the one at the place an item's `unread` says: a jump to a message whose row is not read yet. */
  readBack?: ((place: number) => void) | undefined
}) {
  const { scrollToMessage } = useMessageScroller()
  const [active, setActive] = useState<number | null>(null)
  const [reading, setReading] = useState<{ current: number | null; inView: readonly boolean[] }>({ current: null, inView: [] })
  const [room, setRoom] = useState(0)
  const [area, areaHeight] = useHeight()
  const [box, height] = useHeight()
  const scroller = useRef<HTMLDivElement>(null)
  const [scrolled, setScrolled] = useState(0)
  // Where the pointer is on the rail, from the window's top: the dashes scroll under it while it rests.
  const pointer = useRef<number | null>(null)
  // The message a jump goes to once its row is read, by its id.
  const [going, setGoing] = useState<string | null>(null)

  // Which message is being read, and which turns are in view: read again as the chat scrolls or its rows change.
  useEffect(() => {
    const view = viewport.current
    if (!view || items.length < RAIL_MIN_ITEMS) return
    let frame = 0
    const read = (): void => {
      frame = 0
      const viewTop = view.getBoundingClientRect().top
      // A row not read yet is above the chat's first.
      const tops = rowsOf(view, items).map((row, at) => (row ? row.getBoundingClientRect().top - viewTop : items[at]!.unread !== undefined ? -Infinity : Number.NaN))
      if (tops.some(Number.isNaN)) return
      const area = readArea(view)
      const end = view.scrollHeight - view.scrollTop
      const current = currentItem(tops, area.top, area.bottom)
      const inView = tops.map((_, index) => turnInView(tops, index, area.top, area.bottom, end))
      setReading(was => (was.current === current && was.inView.length === inView.length && was.inView.every((one, at) => one === inView[at]) ? was : { current, inView }))
      // The room at the chat's left: where its column's words start.
      const column = view.querySelector<HTMLElement>('[data-slot="message-scroller-content"]')
      if (column) setRoom(column.getBoundingClientRect().left + (Number.parseFloat(getComputedStyle(column).paddingLeft) || 0) - view.getBoundingClientRect().left)
    }
    const later = (): void => void (frame ||= requestAnimationFrame(read))
    read()
    view.addEventListener('scroll', later, { passive: true })
    const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(later) : undefined
    resized?.observe(view)
    const column = view.querySelector('[data-slot="message-scroller-content"]')
    if (column) resized?.observe(column)
    return () => {
      view.removeEventListener('scroll', later)
      resized?.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [viewport, items])

  // The rail follows the message being read while nobody is on it.
  const count = items.length
  const shown = active !== null && active < count ? active : null
  const open = shown !== null
  const current = reading.current !== null && reading.current < count ? reading.current : null
  const reveal = (index: number): void => {
    if (scroller.current && height > 0) scroller.current.scrollTop = scrolledTo(index, scroller.current.scrollTop, height)
  }
  useLayoutEffect(() => {
    if (!open && current !== null) reveal(current)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reveal` reads the height, which is here.
  }, [open, current, count, height])

  /**
   * `atOnce`: a row just read, as far up as the session is long, is gone to without gliding through all of it, also
   * while the chat glides as its agent works (`scroll-smooth`, which an `auto` scroll follows).
   */
  const scrollTo = (item: RailItem, atOnce = false): void => {
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    // The row lands under the page's top bar, a little below the chat's own top room (its column's top padding, 16px).
    scrollToMessage(item.id, { align: 'start', behavior: atOnce ? 'instant' : still ? 'auto' : 'smooth', scrollMargin: JUMP_OFFSET - 16 })
  }
  // The jump to a message whose row was not read: once it is, to it; read back again when a batch came short of it
  // (another was being read at the click). A message gone from the list is gone from the jump.
  const goingTo = going !== null ? items.find(item => item.id === going) : undefined
  const unread = items.filter(item => item.unread !== undefined).length
  useEffect(() => {
    if (going === null) return
    if (!goingTo) return setGoing(null)
    if (goingTo.unread !== undefined) return readBack?.(goingTo.unread)
    // Read: its row is drawn, and the chat keeps the reader's place as the lines landed above it (`usePlaceKept`). Gone
    // to now, in the step that drew it, not a frame later: a frame of a chat this long can take a slow machine long.
    setGoing(null)
    scrollTo(goingTo, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `goingTo` by its id and whether it is read: a new list of the same items is no new jump.
  }, [going, goingTo?.unread, unread])

  if (items.length < RAIL_MIN_ITEMS) return null

  const card = shown !== null ? items[shown]! : undefined
  const before = current !== null ? (items[current - 1] ?? null) : null
  const after = current !== null ? (items[current + 1] ?? null) : null
  const { left, width } = boxAt(room, open)
  const standing = room >= STANDING_ROOM
  const dashes = dashesHeight(count)
  const overflows = height > 0 && dashes > height

  const jump = (item: RailItem): void => {
    byHand?.()
    if (item.unread === undefined || !readBack) {
      setGoing(null)
      scrollTo(item)
    } else setGoing(item.id)
  }
  /** The item under the pointer, at `y` from the window's top. */
  const underPointer = (y: number): number => itemAt(y - (scroller.current?.firstElementChild?.getBoundingClientRect().top ?? 0), count)
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const to = (index: number): void => {
      event.preventDefault()
      const at = Math.max(0, Math.min(count - 1, index))
      // The keys say the message now, not the pointer resting on the rail they scroll.
      pointer.current = null
      setActive(at)
      reveal(at)
    }
    if (event.key === 'ArrowDown') to((shown ?? -1) + 1)
    else if (event.key === 'ArrowUp') to((shown ?? 1) - 1)
    else if (event.key === 'Home') to(0)
    else if (event.key === 'End') to(count - 1)
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (card) jump(card)
    } else if (event.key === 'Escape' && card) {
      event.preventDefault()
      event.stopPropagation()
      setActive(null)
    }
  }

  return (
    <div
      ref={area}
      data-testid="prompt-rail"
      data-standing={standing || undefined}
      data-current={current ?? undefined}
      className={cn(
        'pointer-events-none absolute inset-x-0 top-(--chat-top,0px) bottom-(--chat-bottom,0px) z-20 select-none pointer-coarse:hidden',
        !standing && 'opacity-0 transition-opacity duration-100 hover:opacity-100 focus-within:opacity-100',
      )}
    >
      <div
        ref={box}
        data-testid="prompt-rail-box"
        data-open={open || undefined}
        className={cn('group/rail absolute top-1/2 -translate-y-1/2 rounded-lg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/70', width > 0 ? 'pointer-events-auto' : 'pointer-events-none')}
        style={{ height: `min(${dashes}px, max(4rem, calc(100% - 5rem)))`, left, width }}
        // A rail with all its dashes in sight leaves the wheel to the chat, whose edge it lies over.
        onWheel={event => {
          if (!overflows) viewport.current?.scrollBy({ top: event.deltaY })
        }}
      >
        <span aria-hidden data-testid="prompt-rail-surface" className={cn(MENU_SURFACE_CLASS, 'pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-140 group-data-open/rail:opacity-100 motion-reduce:transition-none')} />
        <Arrow previous to={before} reach={width >= ARROWS_REACH} onJump={jump} />
        <div
          ref={scroller}
          data-testid="prompt-rail-dashes"
          // Focused through its button alone; its ends fade where more dashes are past them.
          tabIndex={-1}
          className="absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:none]"
          style={overflows ? { maskImage: edgeFade(scrolled > 0, scrolled + height < dashes - 1) } : undefined}
          onScroll={event => {
            setScrolled(event.currentTarget.scrollTop)
            if (pointer.current !== null) setActive(underPointer(pointer.current))
          }}
        >
          <button
            type="button"
            aria-label={`Jump to message: ${card ? plainWords(card.text) : 'your messages'}`}
            className="relative block w-full cursor-pointer bg-transparent outline-none"
            style={{ height: dashes }}
            onMouseDown={event => event.preventDefault()}
            onMouseMove={event => {
              pointer.current = event.clientY
              setActive(underPointer(event.clientY))
            }}
            onMouseLeave={() => {
              pointer.current = null
              setActive(null)
            }}
            onFocus={() => setActive(was => was ?? current ?? 0)}
            onBlur={() => setActive(null)}
            onClick={event => {
              const item = items[underPointer(event.clientY)]
              if (item) jump(item)
              event.currentTarget.blur()
            }}
            onKeyDown={onKeyDown}
          >
            {items.map((item, index) => {
              const from = shown === null ? null : Math.abs(index - shown)
              return (
                <span
                  key={item.id}
                  aria-hidden
                  data-rail-strip
                  data-in-view={reading.inView[index] === true}
                  className={cn(
                    'pointer-events-none absolute left-2 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full transition-transform duration-100',
                    'after:absolute after:inset-0 after:rounded-full after:bg-foreground/55 after:opacity-0 after:transition-opacity after:duration-100 data-[in-view=true]:after:opacity-100',
                    from === 0 ? 'bg-foreground' : 'bg-muted-foreground/25 group-data-open/rail:bg-muted-foreground/60',
                    from === 0 ? 'scale-x-100' : from === 1 ? 'scale-x-[0.667]' : from === 2 ? 'scale-x-[0.417]' : 'scale-x-[0.333]',
                  )}
                  style={{ top: dashTop(index) }}
                />
              )
            })}
          </button>
        </div>
        <Arrow previous={false} to={after} reach={width >= ARROWS_REACH} onJump={jump} />
      </div>
      {card && shown !== null && (
        <Card item={card} place={`${shown + 1} of ${count}`} left={left + width + CARD_GAP} at={(areaHeight - height) / 2 + dashTop(shown) - scrolled} room={areaHeight} />
      )}
    </div>
  )
}

/** An element's height, kept as it changes: the ref that reads it, and the height, 0 until it is laid out. */
function useHeight(): [(element: HTMLElement | null) => void, number] {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => {
    if (!element) return
    setHeight(element.getBoundingClientRect().height)
    if (typeof ResizeObserver !== 'function') return
    const resized = new ResizeObserver(([entry]) => entry && setHeight(entry.contentRect.height))
    resized.observe(element)
    return () => resized.disconnect()
  }, [element])
  return [setElement, height]
}

/** The mask that fades the rail's dashes out at its top, at its foot, or both. */
function edgeFade(top: boolean, foot: boolean): string {
  return `linear-gradient(to bottom, ${top ? 'transparent' : '#000'}, #000 2rem, #000 calc(100% - 2rem), ${foot ? 'transparent' : '#000'})`
}

/**
 * The card of the message under the pointer, beside the rail: who sent it and when, its place among them all, the whole
 * message, cut only where the chat is not tall enough for it, and the start of the agent's answer. Centred on its dash,
 * `at` from the top of the chat, and kept inside the chat, `room` tall. Only drawn: the rail keeps following the pointer.
 */
function Card({ item, place, left, at, room }: { item: RailItem; place: string; left: number; at: number; room: number }) {
  const card = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(0)
  // Measured each time it is drawn, before it is painted: each message's card is as tall as its words.
  useLayoutEffect(() => setHeight(card.current?.offsetHeight ?? 0))
  const top = Math.max(CARD_GAP, Math.min(at - height / 2, room - height - CARD_GAP))
  const answer = item.answer !== undefined ? plainWords(item.answer) : ''
  return (
    <div ref={card} role="presentation" data-testid="prompt-rail-card" className="pointer-events-none absolute w-110" style={{ left, top, maxWidth: `calc(100% - ${left + CARD_GAP}px)` }}>
      {/* A menu's surface, solid: the chat under it does not show through. */}
      <div data-testid="prompt-rail-card-surface" className={cn(MENU_SURFACE_CLASS, 'p-4 text-sm leading-5')}>
        <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
          {item.by !== undefined && <SentBy by={item.by} className="min-w-0 truncate font-medium text-foreground" />}
          {item.sentAt !== undefined && (
            <time dateTime={item.sentAt} className="shrink-0">
              {formatAge(item.sentAt)}, {formatClock(item.sentAt)}
            </time>
          )}
          <span className="ml-auto shrink-0 tabular-nums">{place}</span>
        </div>
        <div className="line-clamp-(--lines) whitespace-pre-wrap [overflow-wrap:anywhere]" style={{ '--lines': Math.max(3, Math.floor((room - CARD_REST) / CARD_LINE)) } as CSSProperties}>
          {plainText(item.text)}
        </div>
        {answer !== '' && (
          <div className="mt-3 border-t border-border pt-3 text-muted-foreground">
            <div className="mb-1 text-xs font-medium">The agent's answer</div>
            <div className="line-clamp-4 [overflow-wrap:anywhere]">{answer}</div>
          </div>
        )}
      </div>
    </div>
  )
}

/** The arrow over the rail (`previous`) or under it: to the message before the one being read, or after it. */
function Arrow({ previous, to, reach, onJump }: { previous: boolean; to: RailItem | null; reach: boolean; onJump: (item: RailItem) => void }) {
  const label = previous ? 'Previous message' : 'Next message'
  const Icon = previous ? ChevronUp : ChevronDown
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              'absolute left-3 z-10 inline-flex -translate-x-1/2 opacity-0 transition-opacity duration-100 focus-within:opacity-100 hover:opacity-100',
              reach ? 'pointer-events-auto' : 'pointer-events-none',
              previous ? 'bottom-full' : 'top-full',
            )}
          />
        }
      >
        <button
          type="button"
          aria-label={label}
          disabled={to === null}
          // A press leaves the keyboard where it was, in the message box, as the rail's own does.
          onMouseDown={event => event.preventDefault()}
          onClick={() => to && onJump(to)}
          className="focus-ring flex size-5 items-center justify-center rounded-md text-foreground hover:bg-accent disabled:opacity-40"
        >
          <Icon className="size-4" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side={previous ? 'top' : 'bottom'}>{label}</TooltipContent>
    </Tooltip>
  )
}
