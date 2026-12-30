import type { ReactNode, RefObject } from 'react'
import type { CardWidth } from '../../src/client.js'
import type { OverviewCard } from './ModuleCards.js'

/** A card as the layout placed it: its width, and whether it is hidden. */
export interface Placed {
  card: OverviewCard
  width: CardWidth
  hidden: boolean
}

// Where a card starts at each width, and how much of a row's leftover it takes. The widths follow
// the Overview's own room, not the window's (the sidebar takes some, or none once hidden): in a
// narrow column every card is full width, in a middling one a card under the whole width is a
// half, and only in a wide one does each start at its own share: a quarter beside three, a third
// beside two. A row its cards do not fill (a card that is not there on this install, a half beside
// a third) is filled by them, each growing by its share (his pick over gaps, and over moving cards
// up out of the order set). A quarter is a third in a middling column: the number tiles, three of
// them a row. A phone's column is always narrow. Each size is said for its own widths only
// (`@max-2xl:`), never as a base class a wider one refines: a module's dashboard.css that defines
// the base class again would win over the refinement.
const FULL = '@max-2xl:basis-full'
export const CARD_FLEX: Record<CardWidth, string> = {
  '1/4': `${FULL} grow-[3] @2xl:basis-[calc(33.333%_-_1.333rem)] @4xl:basis-[calc(25%_-_1.5rem)]`,
  '1/3': `${FULL} grow-[4] @2xl:basis-[calc(50%_-_1rem)] @4xl:basis-[calc(33.333%_-_1.333rem)]`,
  '1/2': `${FULL} grow-[6] @2xl:basis-[calc(50%_-_1rem)]`,
  '2/3': `${FULL} grow-[8] @2xl:basis-[calc(50%_-_1rem)] @4xl:basis-[calc(66.667%_-_0.667rem)]`,
  '3/4': `${FULL} grow-[9] @2xl:basis-[calc(50%_-_1rem)] @4xl:basis-[calc(75%_-_0.5rem)]`,
  '1': 'basis-full grow-[12]',
}

/** Rows of cards, each as wide as its {@link CARD_FLEX} says. */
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
