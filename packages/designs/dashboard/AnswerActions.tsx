import { cn } from '@openagt/util-ui-elements'
import { useAction } from '@openagt/ui/module'
import type { Asked } from '../src/thread.js'
import type { Changed, Sent } from './lib/comments.js'

// What is done with an answer of the agent's, as claude.ai's canvas has it under each change it
// made, quietly, as small words under the answer: Undo takes that answer's change out of the
// boards, and only it, and "Rethink this" asks the agent again for a different try. An answer
// undone says so, and Redo puts its change in again.

/** What is done with the agent's answers of a thread. */
export interface AnswerPresses {
  /** Undo the answer at this place among the thread's replies, or take the undo back. */
  onUndo: (reply: number, undone: boolean) => Promise<Changed>
  /** Ask the agent for a different try at the thread's last ask. */
  onRethink: () => Promise<Sent>
}

/** A small word to press, as quiet as the words around it. */
export function Quiet({ label, disabled, onClick, className }: { label: string; disabled?: boolean; onClick: () => void; className?: string }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={cn('focus-ring rounded-sm text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50', className)}>
      {label}
    </button>
  )
}

export function AnswerActions({ ask, rethink, presses }: { ask: Asked; /** Whether a different try can be asked for. */ rethink: boolean; presses: AnswerPresses }) {
  const { busy, error, run } = useAction()
  const answer = ask.answer
  if (!answer) return null
  const undone = answer.reply.undone
  const first = (name: string) => name.split(/\s+/)[0]
  const undo = !undone && ask.kept !== undefined
  if (!undone && !undo && !rethink) return null
  return (
    <span data-answer-actions className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {undone && (
        <>
          <span>Undone by {first(undone.by.name)}</span>
          <Quiet label="Redo" disabled={busy} onClick={() => void run(() => presses.onUndo(answer.at, false), 'Could not take the undo back')} />
        </>
      )}
      {undo && <Quiet label="Undo" disabled={busy} onClick={() => void run(() => presses.onUndo(answer.at, true), 'Could not undo')} />}
      {rethink && <Quiet label="Rethink this" disabled={busy} onClick={() => void run(() => presses.onRethink(), 'Could not ask again')} />}
      {error && (
        <span role="alert" className="basis-full text-danger">
          {error}
        </span>
      )}
    </span>
  )
}
