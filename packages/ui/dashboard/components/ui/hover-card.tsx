import { PreviewCard } from '@base-ui/react/preview-card'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../../lib/utils.js'
import { MENU_SURFACE_CLASS } from './dropdown-menu.js'
import { HINT_SURFACE_CLASS, POPUP_MOTION_CLASS, usePopupPosition } from './popup-placement.js'

// A link's card that opens while the pointer or the keyboard rests on the link (Base UI's preview
// card): a tooltip that holds presses, on the popover's surface. The link stays a link: a click
// follows it. The card stays while the pointer crosses into it, so what it holds can be pressed.

export const HoverCard = PreviewCard.Root

/** The link: opens its card 300ms after the pointer rests on it, and lets it go 150ms after it left, the time to cross into it. */
export function HoverCardTrigger(props: ComponentProps<typeof PreviewCard.Trigger>) {
  return <PreviewCard.Trigger delay={300} closeDelay={150} {...props} />
}

export function HoverCardContent({
  className,
  sideOffset = 6,
  side = 'top',
  align = 'start',
  anchor,
  look = 'popover',
  children,
  ...props
}: ComponentProps<typeof PreviewCard.Popup> & {
  /** On the popover's surface, padded; or as the sidebar Log's session card, 300 wide, its parts padding themselves ({@link CARD_PARTS}). */
  look?: 'popover' | 'card'
  sideOffset?: number
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  /** What it stands by, where that is not its link: the row a name is the link of. */
  anchor?: ComponentProps<typeof PreviewCard.Positioner>['anchor']
}) {
  const position = usePopupPosition()
  return (
    <PreviewCard.Portal>
      <PreviewCard.Positioner {...position} side={side} sideOffset={sideOffset} align={align} {...(anchor !== undefined ? { anchor } : {})} className="z-50 outline-none">
        <PreviewCard.Popup data-overlay="panel" className={cn(look === 'card' ? cn(HINT_SURFACE_CLASS, CARD_WIDTH) : cn(MENU_SURFACE_CLASS, 'p-3'), POPUP_MOTION_CLASS, className)} {...props}>
          {children as ReactNode}
        </PreviewCard.Popup>
      </PreviewCard.Positioner>
    </PreviewCard.Portal>
  )
}

/** The width of a card ({@link CARD_PARTS}): one for every row, so it never changes size as the pointer goes down a list. */
export const CARD_WIDTH = 'w-75 max-w-[calc(100vw-2rem)]'

/**
 * The parts of a hover card about one thing, the sidebar Log's session card's: what it is (`name`)
 * and how it stands (`state`: its mark, then muted words) in a padded block (`body`), then under a
 * divider its foot (`foot`). On {@link HINT_SURFACE_CLASS}, {@link CARD_WIDTH} wide.
 */
export const CARD_PARTS = {
  body: 'block space-y-2 px-3 py-3',
  name: 'block text-sm font-medium whitespace-pre-wrap break-words',
  state: 'flex items-center gap-1.5 text-xs text-muted-foreground',
  foot: 'border-t border-border px-3 py-2',
} as const

/** One short row of a {@link HoverDetails}' foot: what it says, and its value; a command's or a path's value in mono. */
export type HoverDetail = { name: string; value: ReactNode; mono?: boolean }

/**
 * What a row's card says of a thing whose name the row cuts (a command, a process, a comment), in
 * the parts of the sidebar's session card ({@link CARD_PARTS}): its whole text (`title`, in mono for
 * a command), wrapped, three lines at most; under it how it stands (`state`: "Running · 16s"); then,
 * under the divider, the rest as short rows, a name and its value, three lines at most each. Drawn
 * in a {@link HoverCardContent} of the `card` look.
 */
export function HoverDetails({ title, mono = false, state, details = [] }: {
  title: string
  mono?: boolean
  state?: { mark: ReactNode; said: string } | undefined
  details?: readonly (HoverDetail | false | undefined)[]
}) {
  const rows = details.filter((row): row is HoverDetail => row !== false && row !== undefined)
  return (
    <>
      <div className={CARD_PARTS.body}>
        <p data-card="name" className={cn(CARD_PARTS.name, 'line-clamp-3', mono && 'font-mono wrap-anywhere')}>
          {title}
        </p>
        {state !== undefined && (
          <p data-card="state" className={CARD_PARTS.state}>
            {state.mark}
            <span className="min-w-0 truncate">{state.said}</span>
          </p>
        )}
      </div>
      {rows.length > 0 && (
        <dl data-card="foot" className={cn(CARD_PARTS.foot, 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs')}>
          {rows.map(row => (
            <div key={row.name} className="contents">
              <dt className="text-muted-foreground">{row.name}</dt>
              <dd className={cn('line-clamp-3 wrap-anywhere', row.mono && 'font-mono')}>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}
