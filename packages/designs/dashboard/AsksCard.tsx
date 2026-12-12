import { Check, Loader2, X } from 'lucide-react'
import { Button, cn, formatRelative } from '@openagt/ui/module'
import { AnswerActions, type AnswerPresses } from './AnswerActions.js'
import { askWords, canRethink, firstLine, type DesignAsk } from './lib/asks.js'

// The agent's answers on a design, at a corner of its canvas, opened from the clock in the page's
// bar: every ask, the newest first, what was asked and what the agent answered, each with its Undo
// and the last of its thread with "Rethink this": an Undo takes that answer's change out of the
// boards, and leaves every other.

/** One ask: its words, when, how the agent answered it, and what is done with the answer (its Undo); without `presses`, it is read only. */
export function AskLine({ ask, onOpen, presses }: { ask: DesignAsk; onOpen: () => void; presses: ((id: string) => AnswerPresses) | undefined }) {
  const answer = ask.answer?.reply
  return (
    <li data-ask={`${ask.comment.id}:${ask.word}`} className="space-y-1 px-3 py-2">
      <button type="button" onClick={onOpen} className="focus-ring flex w-full min-w-0 items-center gap-1.5 rounded-sm text-left text-sm">
        {answer ? <Check aria-hidden className={cn('size-3.5 shrink-0', answer.undone ? 'text-muted-foreground' : 'text-success')} /> : <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-warning" />}
        <span className="min-w-0 flex-1 truncate font-medium">{ask.rethink ? askWords(ask) : `“${firstLine(ask.text)}”`}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(answer?.at ?? ask.at)}</span>
      </button>
      <p className={cn('truncate pl-5 text-xs text-muted-foreground', answer?.undone && 'line-through decoration-muted-foreground/50')}>{answer ? firstLine(answer.text) : 'The agent has not answered yet'}</p>
      {answer && presses && (
        <span className="block pl-4">
          <AnswerActions ask={ask} rethink={canRethink(ask)} presses={presses(ask.comment.id)} />
        </span>
      )}
    </li>
  )
}

export function AsksCard({
  asks,
  onOpen,
  onClose,
  presses,
}: {
  /** The design's asks, the newest first. */
  asks: readonly DesignAsk[]
  /** Open an ask's comment, its thread beside its pin. */
  onOpen: (id: string) => void
  onClose: () => void
  /** What is done with the answers of a comment's thread. */
  presses: (id: string) => AnswerPresses
}) {
  return (
    <section data-canvas-tools aria-label="The agent's answers" className="absolute top-3 left-3 z-20 flex max-h-[calc(100%-6rem)] w-80 max-w-[calc(100%-1.5rem)] cursor-default flex-col rounded-lg bg-card shadow-md ring-1 ring-hairline">
      <div className="flex shrink-0 items-center gap-1 border-b border-border py-1 pr-1 pl-3">
        <h2 className="flex-1 text-xs font-semibold">{asks.length === 0 ? 'Asked of the agent' : `Asked of the agent · ${asks.length}`}</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Close the agent's answers" onClick={onClose} className="size-6">
          <X aria-hidden className="size-3.5" />
        </Button>
      </div>
      {asks.length === 0 ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">Nothing asked yet. Comment on a board with "Ask the agent" ticked: its answer shows here, with an Undo.</p>
      ) : (
        <ul className="min-h-0 divide-y divide-border overflow-y-auto">
          {asks.map(ask => (
            <AskLine key={`${ask.comment.id}:${ask.word}`} ask={ask} onOpen={() => onOpen(ask.comment.id)} presses={presses} />
          ))}
        </ul>
      )}
    </section>
  )
}
