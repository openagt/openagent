import type { ReactNode, RefObject } from 'react'
import { responsiveFrom, type CardWidth, type WidthPick } from '../../src/client.js'
import { cn } from '../lib/utils.js'
import type { OverviewCard } from './ModuleCards.js'

/** A card as the layout placed it: what its width is picked to be, and whether it is hidden. */
export interface Placed {
  card: OverviewCard
  width: WidthPick
  hidden: boolean
}

// Where a card starts at each width. The widths follow the Overview's own room, not the window's
// (the sidebar takes some, or none once hidden): in a narrow column every card is full width, in a
// middling one a card under the whole width is a half, and only in a wide one does each start at
// its own share: a quarter beside three, a third beside two. A quarter is a third in a middling
// column: the number tiles, three of them a row. A phone's column is always narrow. Each size is
// said for its own widths only (`@max-2xl:`), never as a base class a wider one refines: a module's
// dashboard.css that defines the base class again would win over the refinement.
const FULL = '@max-2xl:basis-full'
const BASIS: Record<CardWidth, string> = {
  '1/4': `${FULL} @2xl:basis-[calc(33.333%_-_1.333rem)] @4xl:basis-[calc(25%_-_1.5rem)]`,
  '1/3': `${FULL} @2xl:basis-[calc(50%_-_1rem)] @4xl:basis-[calc(33.333%_-_1.333rem)]`,
  '1/2': `${FULL} @2xl:basis-[calc(50%_-_1rem)]`,
  '2/3': `${FULL} @2xl:basis-[calc(50%_-_1rem)] @4xl:basis-[calc(66.667%_-_0.667rem)]`,
  '3/4': `${FULL} @2xl:basis-[calc(50%_-_1rem)] @4xl:basis-[calc(75%_-_0.5rem)]`,
  '1': 'basis-full',
}

// How much of a row's leftover a responsive card takes: its share. So a row its cards do not fill (a card that is not
// there on this install, a half beside a third) is filled by the responsive ones among them (Suleiman's pick over gaps,
// and over moving cards up out of the order set); a card at a width picked for it grows by none (Rom's #3390).
const GROW: Record<CardWidth, string> = { '1/4': 'grow-[3]', '1/3': 'grow-[4]', '1/2': 'grow-[6]', '2/3': 'grow-[8]', '3/4': 'grow-[9]', '1': 'grow-[12]' }

/** Where a card starts in its row, before a responsive one fills it. */
export const cardBasis = ({ card, width }: Pick<Placed, 'card' | 'width'>): string => BASIS[width === 'responsive' ? responsiveFrom(card) : width]

/** How wide a card stands in its row. */
export const cardFlex = (placed: Pick<Placed, 'card' | 'width'>): string => cn(cardBasis(placed), placed.width === 'responsive' && GROW[responsiveFrom(placed.card)])

/** Rows of cards, each as wide as its {@link cardFlex} says. */
export function OverviewRows({ children, rows }: { children: ReactNode; rows?: RefObject<HTMLDivElement | null> }) {
  return (
    <div className="@container">
      {/* 40 down between the rows of parts, 32 across: space, not lines, sets them apart. */}
      <div ref={rows} className="flex flex-wrap gap-x-8 gap-y-10">
        {children}
      </div>
    </div>
  )
}
