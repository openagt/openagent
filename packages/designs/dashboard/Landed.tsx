import { useEffect } from 'react'
import { X } from 'lucide-react'
import { CodeWords, useAction } from '@openagt/ui/module'
import { Quiet, type AnswerPresses } from './AnswerActions.js'
import { askKey, firstLine, type DesignAsk } from './lib/asks.js'
import { BoardWords } from './BoardWords.js'

// An answer of the agent's that came while the canvas is open, as claude.ai's canvas says it: a
// line at the canvas's foot, what changed and Undo, or "The agent replied and changed nothing" and
// Read, which opens its thread. It goes by itself after a while, or by its ✕.

/** How long a line stays. */
const STAYS_MS = 15_000

function Line({ ask, presses, onRead, onGone }: { ask: DesignAsk; presses: AnswerPresses | undefined; onRead: () => void; onGone: () => void }) {
  const { busy, error, run } = useAction()
  const answer = ask.answer!
  const reply = answer.reply
  const changed = (reply.changed?.length ?? 0) > 0
  useEffect(() => {
    const gone = setTimeout(onGone, STAYS_MS)
    return () => clearTimeout(gone)
    // A line stays its while, whatever changes in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div role="status" data-landed={askKey(ask)} className="flex max-w-[min(32rem,calc(100vw-2rem))] items-center gap-2 rounded-lg bg-foreground py-1.5 pr-1.5 pl-3 text-xs text-background shadow-md">
      <span className="min-w-0 truncate">{reply.undone ? 'Undone.' : changed ? <BoardWords text={firstLine(reply.text)} /> : 'The agent replied and changed nothing'}</span>
      {presses && reply.undone && <Quiet label="Redo" disabled={busy} onClick={() => void run(() => presses.onUndo(answer.at, false), 'Could not redo')} className="shrink-0 font-medium text-background hover:underline" />}
      {presses && !reply.undone && changed && ask.kept !== undefined && <Quiet label="Undo" disabled={busy} onClick={() => void run(() => presses.onUndo(answer.at, true), 'Could not undo')} className="shrink-0 font-medium text-background hover:underline" />}
      {(!changed || !presses) && <Quiet label="Read" onClick={onRead} className="shrink-0 font-medium text-background hover:underline" />}
      {/* In the note's own colour: red can hardly be read on it. */}
      {error && <span role="alert" className="shrink-0"><CodeWords text={error} /></span>}
      <button type="button" aria-label="Close" onClick={onGone} className="focus-ring flex size-5 shrink-0 items-center justify-center rounded-sm text-background opacity-70 hover:opacity-100">
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  )
}

export function Landed({ asks, presses, onRead, onGone }: { asks: readonly DesignAsk[]; presses: ((id: string) => AnswerPresses) | undefined; onRead: (id: string) => void; onGone: (key: string) => void }) {
  return asks.map(ask => <Line key={askKey(ask)} ask={ask} presses={presses?.(ask.comment.id)} onRead={() => onRead(ask.comment.id)} onGone={() => onGone(askKey(ask))} />)
}
