import { TriangleAlert } from 'lucide-react'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { Tooltip, TooltipContent, TooltipTrigger } from '@openagt/ui/module'
import { agentErrors, type AgentError } from '../../../src/in-dashboard/log/facts.js'
import { agentOutcome, currentAgentEvents } from '../lib/live-state.js'

// How many errors the agent reported, said in the session's header (#1500): the session page's action
// bar, which stays put while the log scrolls. The errors themselves stay in the log, at the point in
// the session where they happened; this is only the count, and its hover says every headline.
export function AgentErrorCount({ events }: { events: SessionEvent[] }) {
  const errors = errorsToCount(events)
  if (errors.length === 0) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          // Never shrinks: a count clipped to "1 erro" is worse than no count at all, and this row
          // fills up with the branch and its summary long before it runs out of width.
          <span role="alert" className="flex shrink-0 items-center gap-1.5 text-danger">
            <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="font-medium">
              {errors.length} {errors.length === 1 ? 'error' : 'errors'}
            </span>
          </span>
        }
      />
      {/* Every headline, so a session with several says which — the detail stays in the log. */}
      <TooltipContent className="whitespace-pre-line">{errors.map(e => e.headline).join('\n')}</TooltipContent>
    </Tooltip>
  )
}

/**
 * The errors the count says: the latest turn's, but the one its failure already names. A turn the
 * session went on from (a resume after a limit, the person's next message) is history: its errors stay
 * in the log, and a session that has since ended well is not said as erring. A session that failed says why
 * on its "failed" (in the feed's end line), and the error that ended it said again as "1 error" was
 * the same fact twice. An error the turn went on from, or that its failure does not name, still counts.
 */
function errorsToCount(events: readonly SessionEvent[]): AgentError[] {
  const turn = currentAgentEvents(events)
  const errors = agentErrors(turn)
  const outcome = agentOutcome(turn)
  const failure = outcome && !outcome.ok && !outcome.stopped && !outcome.waiting && !outcome.paused ? outcome.detail : undefined
  return failure ? errors.filter(error => !failure.includes(error.headline)) : errors
}
