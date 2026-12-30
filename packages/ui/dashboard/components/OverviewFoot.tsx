import { useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { Plus } from 'lucide-react'
import { useHoldInPlace } from '../lib/scroller.js'
import { cn } from '../lib/utils.js'
import { CARD_FLEX, OverviewRows, type Placed } from './OverviewRows.js'
import { Button } from './ui/button.js'
import { Dialog, PageWide } from './ui/dialog.js'
import { SavedMark, useSaved, type SaveOutcome } from './ui/saved.js'

/** A press under the cards: a finger's height on a phone. */
const FOOT_PRESS = 'max-md:h-11'

/**
 * Under the Overview's cards, arranged or not (Rom's pick, #3351): Add cards, a dialog that previews the ones `off` the
 * page and puts each back where it stood, and Reset to default. Neither is ever dimmed (Rom's #3355): with nothing to add
 * the dialog says so, and a reset says it is saved. Both keep their place on the screen as the cards change in the `rows` above.
 */
export function OverviewFoot({ off, rows, onAdd, onReset }: { off: Placed[]; rows: RefObject<HTMLDivElement | null>; onAdd: (id: string) => void; /** Gives up this page's own layout, and saves it. */ onReset: () => Promise<SaveOutcome> }) {
  const foot = useRef<HTMLDivElement>(null)
  const hold = useHoldInPlace(foot, rows)
  const { saved, confirm } = useSaved()
  return (
    <div ref={foot} className="flex flex-wrap items-center gap-2">
      <AddCards
        cards={off}
        onAdd={id => {
          hold()
          onAdd(id)
        }}
      />
      <Button
        variant="secondary"
        className={FOOT_PRESS}
        onClick={() => {
          hold()
          void confirm(onReset())
        }}
      >
        Reset to default
      </Button>
      {saved && <SavedMark className="ml-1" />}
    </div>
  )
}

/** The press that opens the dialog of the cards to add, which stays open until the last is back on the page. */
function AddCards({ cards, onAdd }: { cards: Placed[]; onAdd: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const rows = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLButtonElement>(null)
  // The last one added stays drawn while the dialog goes.
  const drawn = useRef(cards)
  if (open) drawn.current = cards
  const add = (id: string, at: number): void => {
    flushSync(() => {
      if (cards.length === 1) setOpen(false)
      onAdd(id)
    })
    // Its press is gone with it: the keyboard goes to the one that took its place, or to the one before.
    const presses = rows.current?.querySelectorAll<HTMLElement>('[data-add]')
    presses?.[Math.min(at, presses.length - 1)]?.focus()
  }
  return (
    <>
      <Button variant="secondary" aria-haspopup="dialog" className={FOOT_PRESS} onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        Add cards
      </Button>
      <PageWide.Provider value={drawn.current.length > 0}>
        <Dialog open={open} onOpenChange={setOpen} title="Add cards" initialFocus={first}>
          {drawn.current.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every card is on the Overview.</p>
          ) : (
            <OverviewRows rows={rows}>
              {drawn.current.map((placed, at) => (
                <CardPreview key={placed.card.id} {...placed} press={at === 0 ? first : undefined} onAdd={() => add(placed.card.id, at)} />
              ))}
            </OverviewRows>
          )}
        </Dialog>
      </PageWide.Provider>
    </>
  )
}

/**
 * A card as it would stand on the page (Rom's pick, #3355): with what it shows now, as large and as wide as there, but
 * asleep. Its name and Add stand in its heading's place, on the prompt box too, which has none; a press anywhere on it adds it.
 */
function CardPreview({ card, width, press, onAdd }: Placed & { press: RefObject<HTMLButtonElement | null> | undefined; onAdd: () => void }) {
  return (
    <div onClick={onAdd} className={cn('group/preview min-w-0 cursor-pointer self-start', CARD_FLEX[width], 'grow-0')}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="min-w-0 truncate text-base font-semibold">{card.label}</h3>
        {/* Its press is the card's, which it is in. */}
        <Button ref={press} data-add variant="secondary" size="sm" aria-label={`Add ${card.label}`} className="group-hover/preview:bg-accent">
          <Plus className="size-4" aria-hidden />
          Add
        </Button>
      </div>
      <div inert data-nothing="Nothing to show now" className="empty:text-sm empty:text-muted-foreground empty:before:content-[attr(data-nothing)] [&_section:not(section_section)>div:first-child:has(>h3)]:hidden">
        {card.node}
      </div>
    </div>
  )
}
