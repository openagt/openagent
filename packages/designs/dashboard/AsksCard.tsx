import { Check, ChevronDown, Loader2, X } from 'lucide-react'
import { Button, cn, formatRelative } from '@openagt/ui/module'
import { AnswerActions, type AnswerPresses } from './AnswerActions.js'
import { askWords, canRethink, type DesignAsk } from './lib/asks.js'

// The agent's answers on a design, at a corner of its canvas, as claude.ai's canvas says each
// change it made: the last ask in one line, what was asked and what the agent answered, with Undo
// and "Rethink this". Opened, the earlier asks under it, the newest first, each with its Undo: an
// Undo takes that answer's change out of the boards, and leaves every other.

/** The first line of some words, for a row that is one line. */
const firstLine = (text: string): string => text.split('\n').find(line => line.trim() !== '') ?? ''

function AskLine({ ask, onOpen, presses }: { ask: DesignAsk; onOpen: () => void; presses: (id: string) => AnswerPresses }) {
  const answer = ask.answer?.reply
  return (
    <li data-ask={`${ask.comment.id}:${ask.word}`} className="space-y-1 px-3 py-2">
      <button type="button" onClick={onOpen} className="focus-ring flex w-full min-w-0 items-center gap-1.5 rounded-sm text-left text-sm">
        {answer ? <Check aria-hidden className={cn('size-3.5 shrink-0', answer.undone ? 'text-muted-foreground' : 'text-success')} /> : <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-warning" />}
        <span className="min-w-0 flex-1 truncate font-medium">{ask.rethink ? askWords(ask) : `“${firstLine(ask.text)}”`}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(answer?.at ?? ask.at)}</span>
      </button>
      <p className={cn('truncate pl-5 text-xs text-muted-foreground', answer?.undone && 'line-through decoration-muted-foreground/50')}>{answer ? firstLine(answer.text) : 'The agent has not answered yet'}</p>
      {answer && (
        <span className="block pl-4">
          <AnswerActions ask={ask} rethink={canRethink(ask)} presses={presses(ask.comment.id)} />
        </span>
      )}
    </li>
  )
}

export function AsksCard({
  asks,
  list,
  onList,
  onOpen,
  onClose,
  presses,
}: {
  /** The design's asks, the newest first. */
  asks: readonly DesignAsk[]
  /** Whether the earlier asks are listed under the last one. */
  list: boolean
  onList: (list: boolean) => void
  /** Open an ask's comment, in the comments panel. */
  onOpen: (id: string) => void
  onClose: () => void
  /** What is done with the answers of a comment's thread. */
  presses: (id: string) => AnswerPresses
}) {
  const earlier = asks.length - 1
  return (
    <section data-canvas-tools aria-label="The agent's answers" className="absolute top-3 left-3 z-20 flex max-h-[calc(100%-6rem)] w-80 max-w-[calc(100%-1.5rem)] cursor-default flex-col rounded-lg bg-card shadow-md ring-1 ring-hairline">
      <div className="flex shrink-0 items-center gap-1 border-b border-border py-1 pr-1 pl-3">
        <h2 className="flex-1 text-xs font-semibold">{asks.length === 0 ? 'Asked of the agent' : list ? `Asked of the agent · ${asks.length}` : 'The last ask'}</h2>
        {earlier > 0 && (
          <Button variant="ghost" size="sm" aria-expanded={list} onClick={() => onList(!list)} className="h-6 gap-1 px-1.5 text-xs">
            {list ? 'Only the last' : `Earlier · ${earlier}`}
            <ChevronDown aria-hidden className={cn('size-3 transition-transform', list && 'rotate-180')} />
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" aria-label="Close the agent's answers" onClick={onClose} className="size-6">
          <X aria-hidden className="size-3.5" />
        </Button>
      </div>
      {asks.length === 0 ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">Nothing asked yet. Comment on a board with "Ask the agent" ticked: its answer shows here, with an Undo.</p>
      ) : (
        <ul className="min-h-0 divide-y divide-border overflow-y-auto">
          {(list ? asks : asks.slice(0, 1)).map(ask => (
            <AskLine key={`${ask.comment.id}:${ask.word}`} ask={ask} onOpen={() => onOpen(ask.comment.id)} presses={presses} />
          ))}
        </ul>
      )}
    </section>
  )
}
