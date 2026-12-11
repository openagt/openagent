import { PreviewCard } from '@base-ui/react/preview-card'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../../lib/utils.js'
import { MENU_SURFACE_CLASS } from './dropdown-menu.js'
import { POPUP_MOTION_CLASS, usePopupPosition } from './popup-placement.js'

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
  children,
  ...props
}: ComponentProps<typeof PreviewCard.Popup> & {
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
        <PreviewCard.Popup data-overlay="panel" className={cn(MENU_SURFACE_CLASS, POPUP_MOTION_CLASS, 'p-3', className)} {...props}>
          {children as ReactNode}
        </PreviewCard.Popup>
      </PreviewCard.Positioner>
    </PreviewCard.Portal>
  )
}

/** One short row of a {@link HoverDetails}: what it says, and its value; a command's value in mono. */
export type HoverDetail = { name: string; value: ReactNode; mono?: boolean }

/**
 * What a row's hover card says of a thing whose name the row cuts (a process, a command, a comment):
 * its whole text first, wrapped, a few lines at most, in mono for a command (`command`), then the
 * rest as short rows, a name and its value, each three lines at most. As wide as it needs, up to 22rem
 * (24 with the card's padding) and never wider than the window: a long command wraps, never spans the screen.
 */
export function HoverDetails({ command, text, details = [] }: { command?: string | undefined; text?: string | undefined; details?: readonly (HoverDetail | false | undefined)[] }) {
  const rows = details.filter((row): row is HoverDetail => row !== false && row !== undefined)
  return (
    <div className="flex w-max max-w-[min(22rem,calc(100vw-3.5rem))] flex-col gap-2">
      {command !== undefined && <p className="line-clamp-4 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap">{command}</p>}
      {text !== undefined && <p className="line-clamp-4 text-sm wrap-anywhere whitespace-pre-line">{text}</p>}
      {rows.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          {rows.map(row => (
            <div key={row.name} className="contents">
              <dt className="text-muted-foreground">{row.name}</dt>
              <dd className={cn('line-clamp-3 wrap-anywhere', row.mono && 'font-mono')}>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
