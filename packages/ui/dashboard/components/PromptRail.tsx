import { useEffect, useLayoutEffect, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { JUMP_OFFSET, RAIL_MIN_ITEMS, currentItem, itemAt, markCount, markOf, plainWords, railHeight, topPercent, turnInView, type RailItem } from '../lib/prompt-rail.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { MENU_SURFACE_CLASS } from './ui/dropdown-menu.js'
import { useMessageScroller } from './ui/message-scroller.js'

// The jump list at the chat's left edge (#2503), as T3 Code's timeline minimap draws it: a dash per
// message the person sent, the ones whose turn is in view a step brighter. The pointer over the
// rail widens its dash and the neighbours less, and a card beside it says the message and the
// start of the agent's answer; a click scrolls the chat to the message. The arrows over and under
// the rail go to the message before and after the one being read. With the keyboard on it, ↑ and ↓
// go through the messages, Home and End to the first and the last, Enter jumps, Esc closes the
// card. Not on a touch screen (a phone): there is no pointer to hover it with. Where the chat
// leaves room at its left the rail always stands there; in a narrow chat it shows under the pointer.
// A long session's chat opens on its end: the rail names its every message from the start all the
// same, and a jump to one whose row is not read yet reads the lines back to it, then goes there.

/** The room at the chat's left from which the rail always stands, in pixels. */
const STANDING_ROOM = 48
/** Where the rail stands from the chat's left edge, with the room for it, and how wide it is pressed at most. */
const RAIL_LEFT = 32
const RAIL_WIDTH = 40
/** The room the arrows over and under the rail take beside it. */
const ARROWS_REACH = 14

/** Where the rail stands and how wide it is pressed, for the room at the chat's left. */
function hitStrip(room: number): { left: number; width: number } {
  const gutter = Number.isFinite(room) ? Math.max(0, Math.floor(room)) : 0
  if (gutter < RAIL_LEFT + ARROWS_REACH) return { left: 0, width: Math.min(8, gutter) }
  return { left: RAIL_LEFT, width: Math.min(RAIL_WIDTH, gutter - RAIL_LEFT) }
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
  const [height, setHeight] = useState(0)
  const [rail, setRail] = useState<HTMLDivElement | null>(null)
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

  // The rail's height, which says how many dashes fit it.
  useLayoutEffect(() => {
    if (!rail) return
    setHeight(rail.getBoundingClientRect().height)
    if (typeof ResizeObserver !== 'function') return
    const resized = new ResizeObserver(([entry]) => entry && setHeight(entry.contentRect.height))
    resized.observe(rail)
    return () => resized.disconnect()
  }, [rail])

  /** `atOnce`: a row just read, as far up as the session is long, is gone to without gliding through all of it. */
  const scrollTo = (item: RailItem, atOnce = false): void => {
    const still = atOnce || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
    // The row lands under the page's top bar, a little below the chat's own top room (its column's top padding, 16px).
    scrollToMessage(item.id, { align: 'start', behavior: still ? 'auto' : 'smooth', scrollMargin: JUMP_OFFSET - 16 })
  }
  // The jump to a message whose row was not read: once it is, to it; read back again when a batch came short of it
  // (another was being read at the click). A message gone from the list is gone from the jump.
  const goingTo = going !== null ? items.find(item => item.id === going) : undefined
  const unread = items.filter(item => item.unread !== undefined).length
  useEffect(() => {
    if (going === null) return
    if (!goingTo) return setGoing(null)
    if (goingTo.unread !== undefined) return readBack?.(goingTo.unread)
    // A frame later: the row the lines just read drew is laid out, and the scroller keeps the place it was at. Then
    // once more, a frame after: the scroller keeps a row where it stood when a jump began, so that what the chat adds
    // above it next (its first prompt read, the session's setup line comes over it) does not move it. The first jump
    // began a whole session away from the row: the second begins at it, and keeps it there.
    let frame = requestAnimationFrame(() => {
      scrollTo(goingTo, true)
      frame = requestAnimationFrame(() => {
        setGoing(null)
        scrollTo(goingTo, true)
      })
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `goingTo` by its id and whether it is read: a new list of the same items is no new jump.
  }, [going, goingTo?.unread, unread])

  if (items.length < RAIL_MIN_ITEMS) return null

  const count = items.length
  const shown = active !== null && active < count ? active : null
  const card = shown !== null ? items[shown]! : undefined
  const current = reading.current !== null && reading.current < count ? reading.current : null
  const before = current !== null ? (items[current - 1] ?? null) : null
  const after = current !== null ? (items[current + 1] ?? null) : null
  const marks = markCount(count, height)
  const strips: { items: RailItem[]; inView: boolean }[] = Array.from({ length: marks }, () => ({ items: [], inView: false }))
  for (const [index, item] of items.entries()) {
    const strip = strips[markOf(index, count, marks)]!
    strip.items.push(item)
    strip.inView ||= reading.inView[index] === true
  }
  const activeMark = shown !== null ? markOf(shown, count, marks) : null
  const strip = hitStrip(room)
  const standing = room >= STANDING_ROOM

  const jump = (item: RailItem): void => {
    byHand?.()
    if (item.unread === undefined || !readBack) {
      setGoing(null)
      scrollTo(item)
    } else setGoing(item.id)
  }
  const underPointer = (event: MouseEvent<HTMLElement>): number | null => {
    const box = event.currentTarget.getBoundingClientRect()
    return itemAt(event.clientY, box.top, box.height, count)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const to = (index: number): void => {
      event.preventDefault()
      setActive(Math.max(0, Math.min(count - 1, index)))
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
      data-testid="prompt-rail"
      data-standing={standing || undefined}
      data-current={current ?? undefined}
      className={cn(
        'pointer-events-none absolute top-(--chat-top,0px) bottom-(--chat-bottom,0px) left-0 z-20 w-18 pointer-coarse:hidden',
        !standing && 'opacity-0 transition-opacity duration-100 hover:opacity-100 focus-within:opacity-100',
      )}
    >
      <div className="relative h-full w-full select-none">
        <div
          ref={setRail}
          className={cn('absolute top-1/2 -translate-y-1/2', strip.width > 0 ? 'pointer-events-auto' : 'pointer-events-none')}
          style={{ height: railHeight(count), left: strip.left, width: strip.width }}
          // The chat goes on scrolling under the rail, which lies over its edge.
          onWheel={event => viewport.current?.scrollBy({ top: event.deltaY })}
        >
          <Arrow previous to={before} reach={strip.width >= ARROWS_REACH} onJump={jump} />
          <button
            type="button"
            aria-label={`Jump to message: ${card ? plainWords(card.text) : 'your messages'}`}
            className="absolute inset-y-0 left-0 w-full cursor-pointer bg-transparent before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
            onMouseDown={event => event.preventDefault()}
            onMouseMove={event => setActive(underPointer(event))}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(was => was ?? current ?? 0)}
            onBlur={() => setActive(null)}
            onClick={event => {
              const at = underPointer(event)
              const item = at !== null ? items[at] : undefined
              if (item) jump(item)
              event.currentTarget.blur()
            }}
            onKeyDown={onKeyDown}
          >
            {strips.map((one, index) => {
              const from = activeMark === null ? null : Math.abs(index - activeMark)
              return (
                <span
                  key={one.items[0]?.id ?? index}
                  aria-hidden
                  data-rail-strip
                  data-in-view={one.inView}
                  className={cn(
                    'pointer-events-none absolute left-0 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full transition-transform duration-100',
                    'after:absolute after:inset-0 after:rounded-full after:bg-foreground/55 after:opacity-0 after:transition-opacity after:duration-100 data-[in-view=true]:after:opacity-100',
                    from === 0 ? 'bg-muted-foreground/60' : 'bg-muted-foreground/25',
                    from === 0 ? 'scale-x-100' : from === 1 ? 'scale-x-[0.667]' : from === 2 ? 'scale-x-[0.417]' : 'scale-x-[0.333]',
                  )}
                  style={{ top: `${topPercent(index, marks)}%` }}
                />
              )
            })}
            {card && shown !== null && (
              // Only drawn: it lies over the chat's column, and the rail under it keeps following the pointer. A menu's
              // surface, solid: the chat under it does not show through.
              <span role="presentation" data-testid="prompt-rail-card" className="pointer-events-none absolute left-8 w-80 -translate-y-1/2" style={{ top: `${topPercent(shown, count)}%` }}>
                <span data-testid="prompt-rail-card-surface" className={cn(MENU_SURFACE_CLASS, 'block p-3 text-left')}>
                  <span className="block truncate text-sm leading-5 font-medium">{plainWords(card.text)}</span>
                  {card.answer !== undefined && plainWords(card.answer) !== '' && <span className="mt-1 line-clamp-3 text-sm leading-5 text-muted-foreground">{plainWords(card.answer)}</span>}
                </span>
              </span>
            )}
          </button>
          <Arrow previous={false} to={after} reach={strip.width >= ARROWS_REACH} onJump={jump} />
        </div>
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
              'absolute left-1 z-10 inline-flex -translate-x-1/2 opacity-0 transition-opacity duration-100 focus-within:opacity-100 hover:opacity-100',
              reach ? 'pointer-events-auto' : 'pointer-events-none',
              previous ? 'bottom-[calc(100%+6px)]' : 'top-[calc(100%+6px)]',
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
