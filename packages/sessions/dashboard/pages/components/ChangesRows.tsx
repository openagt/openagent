import { useLayoutEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@openagt/ui/module'
import { partPrs, PR_MARKS, RowsOfSession, type UiChatPartProps } from '@openagt/sessions/parts'
import { hasManyPrs } from '../lib/labelled-prs.js'
import { WorkRows } from './EarlierPrRows.js'

// The rows of a session's Changes, in its Activity panel (`WorkRows`).
// With many pull requests (his pick, #3368) each row says its request's title, and the merged and
// closed ones are behind one line under the others, "31 merged", which unfolds them. A merged one
// whose row still has a next step (files left uncommitted after the merge) waits on the person: it
// stays with the others. The rows are the page's and several modules', and whether one has a step is only known
// once it is drawn, so the rows are placed by CSS and counted as they are drawn.

/** A row to fold: its request merged or closed, and no next step waits. */
const FOLDED = '[data-ended]:not(:has([data-next-step]))'

/** How many rows are folded: "31 merged", "31 merged, 1 closed". */
const foldedWords = (merged: number, closed: number): string => [merged > 0 && `${merged} merged`, closed > 0 && `${closed} closed`].filter(Boolean).join(', ')

export function ChangesRows({ session }: { session: UiChatPartProps }) {
  const many = hasManyPrs(partPrs(session))
  const [rows, setRows] = useState<HTMLDivElement | null>(null)
  const [folded, setFolded] = useState('')
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    if (!rows || !many) return
    const read = () => {
      const ended = [...rows.querySelectorAll(FOLDED)]
      const merged = ended.filter(row => row.getAttribute('data-ended') === 'merged').length
      setFolded(foldedWords(merged, ended.length - merged))
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(rows, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ended', 'data-next-step'] })
    return () => observer.disconnect()
  }, [rows, many])
  const { Icon, tone } = PR_MARKS[folded.includes('merged') ? 'merged' : 'closed']
  return (
    <div
      ref={setRows}
      // The keyboard goes through the rows as they are seen, where the browser can (`reading-flow`).
      className={cn('flex flex-col', many && '[reading-flow:flex-visual] [&>[data-ended]:not(:has([data-next-step]))]:order-2', many && !open && '[&>[data-ended]:not(:has([data-next-step]))]:hidden')}
    >
      <RowsOfSession session={session} titled={many}>
        <WorkRows session={session} />
      </RowsOfSession>
      {many && folded !== '' && (
        <button type="button" aria-expanded={open} className="focus-ring order-1 -mx-1.5 flex min-h-8 items-center gap-2 rounded-md px-1.5 text-sm hover:bg-accent" onClick={() => setOpen(!open)}>
          <Icon className={cn('size-4 shrink-0', tone)} aria-hidden />
          <span className="flex-1 text-start">{folded}</span>
          <ChevronDown className={cn('mr-1 size-3.5 shrink-0 text-muted-foreground', open && 'rotate-180')} aria-hidden />
        </button>
      )}
    </div>
  )
}
