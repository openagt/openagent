import { useState } from 'react'
import { Check } from 'lucide-react'
import type { ChoiceRequest } from '../../../src/log/run-event.js'
import { cn } from '@openagt/ui/module'
import { pickedIds } from '../../../src/log/open-choices.js'

// An answered gate, collapsed to one line (#1455 bonus 2 / item 6): what was decided stays
// visible and expandable instead of vanishing under the cursor, but takes no more of the page
// than a row. Used by the transcript's resolved `choice` rows. A person's pick is in a bubble's
// colour on the right, as all a person did is (the rule at the top of `EventList.tsx`); one a
// headless run made itself (`auto`) is an outlined card on the left.
export function AnsweredChoice({
  choice,
  pick,
  auto = false,
}: {
  choice: ChoiceRequest
  /** What was picked: an option id, or the selected subset of ids for a multi select. */
  pick: string | readonly string[]
  auto?: boolean | undefined
}) {
  const [expanded, setExpanded] = useState(false)
  const picked = new Set(pickedIds(pick))
  return (
    <div className={cn('overflow-hidden rounded-lg', auto ? 'border border-border' : 'max-w-[85%] min-w-0 self-end bg-(--sent)')}>
      <button
        type="button"
        onClick={() => setExpanded(e => !e)}
        className="flex w-full items-baseline gap-2 px-4 py-2 text-left text-xs text-muted-foreground hover:bg-accent/40"
        aria-expanded={expanded}
      >
        <Check className="h-3.5 w-3.5 shrink-0 self-center text-success" aria-hidden />
        <span className="truncate font-medium text-foreground">{choice.title}</span>
        <span className="ml-auto shrink-0">{expanded ? 'Collapse' : 'Expand'}</span>
      </button>
      {expanded && (
        <div className="border-t border-border p-4">
          <ul className="space-y-1 text-sm">
            {choice.options.map(o => (
              <li key={o.id} className={cn('flex items-baseline gap-2', picked.has(o.id) ? '' : 'text-muted-foreground')}>
                <span className="flex w-4 shrink-0 self-center text-success">{picked.has(o.id) && <Check role="img" aria-label="Picked" className="h-3.5 w-3.5" />}</span>
                <span>{o.label}</span>
              </li>
            ))}
            {picked.size === 0 && <li className="text-muted-foreground">Accepted none</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
