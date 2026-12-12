import { Redo2, RefreshCw, Undo2 } from 'lucide-react'
import { Button, useAction } from '@openagt/ui/module'
import type { Asked } from '../src/thread.js'
import type { Changed, Sent } from './lib/comments.js'

// What is done with an answer of the agent's, as claude.ai's canvas has it under each change it
// made: Undo puts the boards back as they were before the ask, and "Rethink this" asks the agent
// again for a different try. An answer undone says so, and the one whose Undo it was takes it back
// (Redo).

/** What is done with the agent's answers of a thread. */
export interface AnswerPresses {
  /** Undo the answer at this place among the thread's replies, or take the undo back. */
  onUndo: (reply: number, undone: boolean) => Promise<Changed>
  /** Ask the agent for a different try at the thread's last ask. */
  onRethink: () => Promise<Sent>
}

export function AnswerActions({ ask, rethink, presses }: { ask: Asked; /** Whether a different try can be asked for. */ rethink: boolean; presses: AnswerPresses }) {
  const { busy, error, run } = useAction()
  const answer = ask.answer
  if (!answer) return null
  const undone = answer.reply.undone
  const first = (name: string) => name.split(/\s+/)[0]
  return (
    <span data-answer-actions className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      {undone ? (
        <>
          <span>Undone by {first(undone.by.name)}</span>
          {undone.here && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => presses.onUndo(answer.at, false), 'Could not take the undo back')} className="h-6 gap-1 px-1.5 text-xs">
              <Redo2 aria-hidden className="size-3" />
              Redo
            </Button>
          )}
        </>
      ) : (
        ask.kept !== undefined && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => presses.onUndo(answer.at, true), 'Could not undo')} className="h-6 gap-1 px-1.5 text-xs">
            <Undo2 aria-hidden className="size-3" />
            Undo
          </Button>
        )
      )}
      {rethink && (
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => presses.onRethink(), 'Could not ask again')} className="h-6 gap-1 px-1.5 text-xs">
          <RefreshCw aria-hidden className="size-3" />
          Rethink this
        </Button>
      )}
      {error && (
        <span role="alert" className="basis-full text-danger">
          {error}
        </span>
      )}
    </span>
  )
}
