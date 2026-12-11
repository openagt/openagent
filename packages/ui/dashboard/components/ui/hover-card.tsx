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
  children,
  ...props
}: ComponentProps<typeof PreviewCard.Popup> & { sideOffset?: number; side?: 'top' | 'bottom'; align?: 'start' | 'center' | 'end' }) {
  const position = usePopupPosition()
  return (
    <PreviewCard.Portal>
      <PreviewCard.Positioner {...position} side={side} sideOffset={sideOffset} align={align} className="z-50 outline-none">
        <PreviewCard.Popup data-overlay="panel" className={cn(MENU_SURFACE_CLASS, POPUP_MOTION_CLASS, 'p-3', className)} {...props}>
          {children as ReactNode}
        </PreviewCard.Popup>
      </PreviewCard.Positioner>
    </PreviewCard.Portal>
  )
}
