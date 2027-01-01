import { isValidElement, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, GripVertical, MoveHorizontal, SlidersHorizontal, Trash2 } from 'lucide-react'
import { ownPick, widthsFor, type CardWidth, type OverviewLayouts, type WidthPick } from '../../src/client.js'
import { usePageDrag } from '../lib/page-drag.js'
import { updatePreferences } from '../lib/preferences.js'
import { cn } from '../lib/utils.js'
import type { OverviewCard } from './ModuleCards.js'
import { FadeWhileStale } from './FadeWhileStale.js'
import { OverviewFoot } from './OverviewFoot.js'
import { cardFlex, OverviewRows, type Placed } from './OverviewRows.js'
import { Button } from './ui/button.js'
import type { SaveOutcome } from './ui/saved.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'

/** What is no card but stands among them, full width, right under the card `card`, or first when that card is not on the page or there is none: the notices, under what needs the person, one under the other. */
export interface Under {
  card: string | undefined
  node: ReactNode
}

/** An {@link Under}'s room in the rows: none when it draws nothing, so it leaves no gap. */
function UnderCards({ under }: { under: Under }) {
  return <div className="min-w-0 basis-full space-y-2 empty:hidden">{under.node}</div>
}

/** The key of {@link Under} among the cards. */
const UNDER = 'under'

/** The cards with `under` drawn after the card it names, or before them all. */
function withUnder<T extends { card: OverviewCard }>(cards: T[], under: Under, draw: (placed: T, at: number) => ReactNode): ReactNode[] {
  const after = cards.findIndex(({ card }) => card.id === under.card)
  const drawn = cards.map(draw)
  drawn.splice(after + 1, 0, <UnderCards key={UNDER} under={under} />)
  return drawn
}

const WIDTH_WORDS: Record<CardWidth, string> = { '1/4': '¼', '1/3': '⅓', '1/2': '½', '2/3': '⅔', '3/4': '¾', '1': 'Full' }

/** Where Customize stands on the cards: the room kept for it at the end of a card's heading, whether it shows or not. */
const HEADING_ROOM = '[&_section>div:first-child:has(>h2)]:pr-7.5'
/** The same for Done, which is wider: what the heading has at its right, not drawn meanwhile, gives it its width and keeps its height, so the name is cut no sooner than it must. */
const DONE_ROOM = '[&_section>div:first-child:has(>h2)]:pr-17 [&_section>div:first-child>h2~*]:w-0 [&_section>div:first-child>h2~*]:whitespace-nowrap'
/**
 * What a card's heading has at its right waits for the pointer on the card (Rom's #3325); the keyboard on it, or its menu
 * open, shows it too. Meanwhile it takes no width, so it cuts no name (#3397): it runs out to its left, under the name,
 * and so shows and fades where it stands.
 */
const HEADING_WAITS =
  '[&_section>div:first-child>h2~*]:transition-opacity [&:not(:hover)_section>div:first-child>h2~:not(:has(:focus-visible,[data-popup-open]))]:opacity-0 [&:not(:hover)_section>div:first-child>h2~:not(:has(:focus-visible,[data-popup-open]))]:w-0 [&:not(:hover)_section>div:first-child>h2~:not(:has(:focus-visible,[data-popup-open]))]:justify-end [&:not(:hover)_section>div:first-child>h2~:not(:has(:focus-visible,[data-popup-open]))]:whitespace-nowrap'

/** Where a dragged card lands: beside a card, or at the end. */
type Aim = { id: string; side: 'before' | 'after' } | 'end'

const sameAim = (a: Aim, b: Aim): boolean => (a === 'end' || b === 'end' ? a === b : a.id === b.id && a.side === b.side)

/** Where a card dragged to (`x`, `y`) lands among the cards drawn in `rows`: beside the nearest one, before it by its first half and after it by its second, or at the end, below them all. */
function aimAt(rows: Element | null, x: number, y: number): Aim {
  const boxes = [...(rows?.querySelectorAll<HTMLElement>(':scope > [data-card]') ?? [])].map(card => ({ id: card.dataset.card!, box: card.getBoundingClientRect() }))
  if (boxes.every(({ box }) => y > box.bottom)) return 'end'
  const away = ({ box }: { box: DOMRect }): number => Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom))
  const { id, box } = boxes.reduce((nearest, card) => (away(card) < away(nearest) ? card : nearest))
  return { id, side: x > box.left + box.width / 2 ? 'after' : 'before' }
}

/** A card's name for the view transition that slides it: its id, in the letters a name may have. */
const transitionName = (id: string): string => `card-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`

/** The bar in the gap beside a card where a dragged card lands. */
function DropBar({ side }: { side: 'before' | 'after' }) {
  return <span data-drop={side} aria-hidden className={cn('pointer-events-none absolute inset-y-0 z-20 w-1 rounded-full bg-primary', side === 'before' ? '-left-4.5' : '-right-4.5')} />
}

/**
 * The Overview's cards in rows, each at its width, in their order, a row's responsive cards filling it. The
 * cards of one row are as tall as its tallest, their content at the top: three bottoms at three
 * heights read as unfinished.
 *
 * While the person arranges them (`arranging`), on the cards themselves (his pick over a list in a
 * panel): each card on the page is drawn as it stands, at its width, with a small bar on its top
 * edge — a handle it is dragged by (or moved with the arrow keys; on a touch screen, by the buttons
 * either side), the widths it fits, and a bin, which removes it from the page. While a card is dragged, the
 * cards stand still and a bar in a gap shows where it lands: wherever the pointer is, over the
 * sidebar too, beside the card nearest to it. The cards'
 * own buttons do nothing meanwhile, and the cards are the same ones throughout: none is read again
 * or loses what was typed in it. Every change is the layout at once, the cards sliding to their
 * new places: this page's (the picked project's, or the one of every project, which also lays out a
 * project never arranged on its own).
 *
 * Under the cards, arranged or not: Add cards and Reset to default ({@link OverviewFoot}).
 *
 * With a mouse (`onCustomize`), each card has the press that starts arranging, last at its heading's end, and what else
 * its heading has there waits with it for the pointer. The same press, Done while the page is arranged, ends it.
 */
export function OverviewCards({
  arranged,
  under,
  until,
  cardsRead,
  layouts,
  layoutKey,
  arranging,
  onCustomize,
}: {
  arranged: Placed[]
  under: Under
  /** A card whose first answer is still out and can outgrow its waiting room: nothing after it is drawn yet, so nothing is pushed when it answers. */
  until?: string | undefined
  /** Whether `arranged` has every card there is. Until then nothing under the cards is drawn: it would be pushed down, and a layout written then would forget the cards still to come. */
  cardsRead: boolean
  /** The layouts a change is written to, under `layoutKey`, this page's. */
  layouts: OverviewLayouts | undefined
  layoutKey: string
  arranging: boolean
  /** Customize was pressed on a card, or Done: told the press. None where nothing hovers: the page's own corner has that press, and the headings show all they have. */
  onCustomize?: ((press: HTMLButtonElement) => void) | undefined
}) {
  /** The id of the card being dragged. */
  const [dragging, setDragging] = useState<string | null>(null)
  const rows = useRef<HTMLDivElement>(null)
  // Where the card being dragged lands ({@link aimAt}), none until it has moved. It is drawn as a bar in the gap,
  // over the page, never as room in the grid: a slot that took room pushed the cards from under the
  // pointer, which then aimed elsewhere, and the slot flickered between the two.
  const [aimed, setAimed] = useState<Aim | undefined>(undefined)
  const endDrag = (): void => {
    setDragging(null)
    setAimed(undefined)
  }
  /** The layout changed: by a press or a key, the cards stand in their new places at once. None (the card moved is gone): nothing is written. */
  const write = (next: Placed[] | undefined): void => {
    if (next === undefined) return
    updatePreferences({
      overviewLayouts: {
        ...layouts,
        [layoutKey]: next.map(({ card, width, hidden }) => ({ id: card.id, ...(hidden ? { hidden: true as const } : {}), ...(width !== ownPick(card) ? { width } : {}) })),
      },
    })
  }
  /** This page's own layout given up: a project's page then stands as the all-projects one does. */
  const reset = (): Promise<SaveOutcome> => {
    const { [layoutKey]: _own, ...rest } = layouts ?? {}
    return updatePreferences({ overviewLayouts: rest })
  }
  /**
   * The layout changed by a drag: the cards slide to where they now stand, the browser's own view
   * transition, each card named for itself; under reduced motion, or where the browser has none, they just stand there.
   */
  const slide = (next: Placed[] | undefined): void => {
    if (next === undefined) return
    const apply = (): void => flushSync(() => write(next))
    if (typeof document.startViewTransition === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply)
    else apply()
  }
  /** The layout with the card `id` put where `before` stands (the end, when none), shown or not; none when the card is gone. */
  const moved = (id: string, before: string | undefined, hidden: boolean): Placed[] | undefined => {
    const moving = arranged.find(placed => placed.card.id === id)
    // A package's card can leave the page while it is held (its package removed, a project picked on another tab).
    if (!moving) return undefined
    const rest = arranged.filter(placed => placed.card.id !== id)
    const at = before === undefined ? rest.length : rest.findIndex(placed => placed.card.id === before)
    rest.splice(at < 0 ? rest.length : at, 0, { ...moving, hidden })
    return rest
  }
  /** The layout with the card `id` changed. */
  const changed = (id: string, picked: Partial<Pick<Placed, 'width' | 'hidden'>>): Placed[] => arranged.map(placed => (placed.card.id === id ? { ...placed, ...picked } : placed))
  const shown = arranged.filter(placed => !placed.hidden)
  const off = arranged.filter(placed => placed.hidden)
  /** The card one step earlier or later among the shown ones. */
  const step = (id: string, by: -1 | 1): void => {
    const at = shown.findIndex(placed => placed.card.id === id)
    const to = at + by
    if (to < 0 || to >= shown.length) return
    // Before the card it passes when moving up; before the one after that when moving down.
    write(moved(id, by < 0 ? shown[to]!.card.id : shown[to + 1]?.card.id, false))
  }
  /** Put the dragged card where it is aimed. */
  const land = (id: string, to: Aim): void => {
    if (to === 'end') return slide(moved(id, undefined, false))
    // Dropped beside itself: it stays where it was.
    if (to.id === id) return
    const at = shown.findIndex(placed => placed.card.id === to.id)
    const before = to.side === 'before' ? to.id : shown.slice(at + 1).find(placed => placed.card.id !== id)?.card.id
    slide(moved(id, before, false))
  }
  usePageDrag(dragging !== null, rows, {
    over: event => {
      const to = aimAt(rows.current, event.clientX, event.clientY)
      setAimed(was => (was !== undefined && sameAim(was, to) ? was : to))
    },
    drop: () => {
      if (dragging !== null && aimed !== undefined) land(dragging, aimed)
      endDrag()
    },
  })
  const last = shown.at(-1)?.card.id
  const cards = withUnder(shown, under, ({ card, width }, at) => (
    <FadeWhileStale
      key={card.id}
      data-card={card.id}
      // The card being moved stays where it was, faded, until it is dropped where the bar shows.
      // A card that draws nothing now (every tip opened) takes no room, but while it is arranged.
      // One that holds nothing (`EmptyNote`) stays its one line beside a taller card.
      className={cn('group/overview-card relative flex min-w-0 flex-col has-[[data-empty]:only-child]:self-start', cardFlex({ card, width }), onCustomize && (arranging ? DONE_ROOM : cn(HEADING_ROOM, HEADING_WAITS)), !arranging && 'has-[>div:empty]:hidden', arranging && 'cursor-grab rounded-lg outline-1 outline-offset-8 outline-hairline outline-dashed', dragging === card.id && 'opacity-40')}
      {...(arranging && {
        draggable: true,
        onDragStart: (event: DragEvent) => {
          event.dataTransfer.effectAllowed = 'move'
          setDragging(card.id)
        },
        onDragEnd: endDrag,
        style: { viewTransitionName: transitionName(card.id) },
      })}
    >
      {arranging && (
        <>
          {/* Where the dragged card lands: a bar in the gap at this card's edge, laid over the page. */}
          {dragging !== null && aimed !== undefined && (aimed === 'end' ? card.id === last && <DropBar side="after" /> : aimed.id === card.id && <DropBar side={aimed.side} />)}
          <CardBar
            label={card.label}
            widths={widthsFor(card)}
            width={width}
            first={at === 0}
            last={at === shown.length - 1}
            onStep={by => step(card.id, by)}
            onWidth={picked => write(changed(card.id, { width: picked }))}
            onHide={() => {
              flushSync(() => write(changed(card.id, { hidden: true })))
              // Its bin is gone with it: the keyboard goes to the bin of the card that took its place, or of the one before.
              const bins = rows.current?.querySelectorAll<HTMLElement>('[role="toolbar"] > :last-child > button')
              bins?.[Math.min(at, bins.length - 1)]?.focus()
            }}
            // Where Done stands above the card, the bar ends before it.
            {...(onCustomize && card.headless && { className: 'right-17' })}
          />
        </>
      )}
      {onCustomize && <CustomizePress above={card.headless === true} arranging={arranging} onPress={onCustomize} />}
      {/* The card as it stands; while it is arranged, its own buttons asleep, its sentence still for a screen reader alone, so arranging moves nothing, and its heading's link to its page not drawn. */}
      <div inert={arranging} data-nothing={`${card.label}: nothing to show now`} className={cn('flex min-w-0 flex-1 flex-col *:flex-1', arranging && 'select-none empty:min-h-16 empty:items-center empty:justify-center empty:text-sm empty:text-muted-foreground empty:before:flex-none empty:before:content-[attr(data-nothing)] [&_section>div:first-child>h2~*]:invisible')}>
        {card.node}
      </div>
    </FadeWhileStale>
  ))
  // Until the card that can outgrow its room has answered, the ones after it wait.
  const drawnTo = arranging ? -1 : cards.findIndex(node => isValidElement(node) && node.key === until)

  return (
    <div className="space-y-10">
      <OverviewRows rows={rows}>
        {drawnTo < 0 ? cards : cards.slice(0, drawnTo + 1)}
        {cardsRead && shown.length === 0 && <p className="basis-full text-sm text-muted-foreground">You removed every card from the Overview.</p>}
      </OverviewRows>
      {cardsRead && drawnTo < 0 && <OverviewFoot off={off} rows={rows} onAdd={id => write(changed(id, { hidden: false }))} onReset={reset} />}
    </div>
  )
}

/**
 * The press that starts arranging the page, on each card, and ends it: one button throughout, so the pointer and the
 * keyboard are still on it. It ends on the card's edge, last at its heading, or `above` a card that has no heading. It
 * waits for the pointer on its card, or the keyboard on it; while the page is arranged it is a green Done on every card
 * (Rom's pick, #3344).
 */
function CustomizePress({ above, arranging, onPress }: { above: boolean; arranging: boolean; onPress: (press: HTMLButtonElement) => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            data-customize
            onClick={event => onPress(event.currentTarget)}
            {...(arranging
              ? { size: 'sm', className: cn('absolute right-0 z-10 h-6 gap-1 bg-success-fill pr-2 pl-1.5 text-xs font-semibold text-background shadow-xs hover:bg-success-fill-hover active:bg-success-fill-active', above ? 'bottom-full mb-0.5' : 'top-0.5') }
              : { variant: 'ghost', size: 'icon-sm', 'aria-label': 'Customize', className: cn('absolute z-10 text-muted-foreground opacity-0 transition-opacity group-hover/overview-card:opacity-100 focus-visible:opacity-100', above ? 'right-0 bottom-full' : 'top-0 -right-1.5') })}
          />
        }
      >
        {arranging ? (
          <>
            <Check className="size-3.5" strokeWidth={3} aria-hidden />
            Done
          </>
        ) : (
          <SlidersHorizontal className="size-4" aria-hidden />
        )}
      </TooltipTrigger>
      {/* Done says itself. */}
      {!arranging && <TooltipContent>Customize</TooltipContent>}
    </Tooltip>
  )
}

/** A section of a card's bar: its presses on a ground of their own, apart from the next section's (Rom's pick, #3394). */
const BAR_SECTION = 'flex items-center rounded-md bg-foreground/5'

/** The bar above a card while the page is arranged, so it covers none of the card: its handle, its widths, and the bin. */
function CardBar({ label, widths, width, first, last, onStep, onWidth, onHide, className }: { label: string; widths: WidthPick[]; width: WidthPick; first: boolean; last: boolean; onStep: (by: -1 | 1) => void; onWidth: (width: WidthPick) => void; onHide: () => void; className?: string }) {
  return (
    // On the card's frame, over its top edge and above the card: it covers none of the card, however narrow the card or
    // long its title, and the card keeps its place. Its ground hides the frame's line under it, nothing else.
    <div role="toolbar" aria-label={label} className={cn('absolute right-0 bottom-full z-10 flex h-5 items-center gap-2 bg-background px-1 pointer-coarse:gap-6', className)}>
      <div className={BAR_SECTION}>
        {/* A cursor of its own: the card has the grab hand all over, so with that one too nothing would change on the handle. */}
        <button
          type="button"
          aria-label={`Move ${label} with the arrow keys`}
          onKeyDown={event => {
            const by = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0
            if (by === 0) return
            event.preventDefault()
            onStep(by)
          }}
          className="focus-ring not-pointer-coarse:flex size-5 cursor-move items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground pointer-coarse:hidden"
        >
          <GripVertical className="h-4 w-4" aria-hidden />
        </button>
        {/* A touch screen drags nothing: there a card moves by a press. */}
        <span className="not-pointer-coarse:hidden pointer-coarse:flex pointer-coarse:gap-6">
          <BarButton label={`Move ${label} earlier`} disabled={first} onClick={() => onStep(-1)}>
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </BarButton>
          <BarButton label={`Move ${label} later`} disabled={last} onClick={() => onStep(1)}>
            <ChevronRight className="h-4 w-4" aria-hidden />
          </BarButton>
        </span>
      </div>
      {widths.length > 1 && (
        // Not in a narrow column, where every part is full width.
        <div role="group" aria-label={`Width of ${label}`} className={cn(BAR_SECTION, 'text-xs @max-2xl:hidden')}>
          {widths.map(option => {
            const press = {
              type: 'button' as const,
              'aria-pressed': option === width,
              onClick: () => onWidth(option),
              className: cn('focus-ring h-5 min-w-5 rounded-md px-1 tabular-nums transition-colors', option === width ? 'bg-card text-foreground shadow-sm ring-1 ring-hairline' : 'text-muted-foreground hover:bg-accent hover:text-foreground'),
            }
            if (option !== 'responsive')
              return (
                <button key={option} {...press}>
                  {WIDTH_WORDS[option]}
                </button>
              )
            // An icon, close to its neighbors: its word would lay the bar of a card a quarter wide over the card beside it.
            return (
              <Tooltip key={option}>
                <TooltipTrigger render={<button {...press} className={cn(press.className, 'px-0.5')} aria-label="Responsive" />}>
                  <MoveHorizontal className="size-4" aria-hidden />
                </TooltipTrigger>
                <TooltipContent>Responsive: fills the free space in its row</TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      )}
      <div className={BAR_SECTION}>
        {/* No ✕: right above Done, it read as closing the bar. */}
        <BarButton label={`Remove ${label} from the Overview`} hint="Remove from the Overview. “Add cards” brings it back." onClick={onHide}>
          <Trash2 className="size-3.5" aria-hidden />
        </BarButton>
      </div>
    </div>
  )
}

/** A press of the bar, named `label`; its tooltip says `hint`, or else its name. */
function BarButton({ label, hint = label, disabled = false, onClick, children }: { label: string; hint?: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      {/* Drawn as small as the bar is tall; under a finger it takes 44 px all round, beyond what it draws. */}
      <TooltipTrigger
        render={<button type="button" aria-label={label} disabled={disabled} onClick={onClick} className="focus-ring relative flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50 pointer-coarse:after:absolute pointer-coarse:after:-inset-3" />}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  )
}
