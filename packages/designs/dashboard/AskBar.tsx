import { useEffect, useState } from 'react'
import { ArrowUp, ChevronRight, Loader2, MousePointerClick, X } from 'lucide-react'
import { CodeWords, Button, Textarea, Tooltip, TooltipContent, TooltipTrigger, cn, useAction } from '@openagt/ui/module'
import type { AnswerPresses } from './AnswerActions.js'
import { AskLine } from './AsksCard.js'
import { sendsOnEnter, useGrowing, useUnsent, type Reach } from './CommentBox.js'
import type { DesignAsk } from './lib/asks.js'
import type { AskWork } from './lib/reach.js'

// The toolbar's Ask the agent, as a design tool has it: a wide bar just over the toolbar,
// "Describe a change". What is typed goes to the design's session as an ask, as a comment with
// "Ask the agent" ticked does: about what is selected (an element, a board, what was drawn), which
// the bar names; with nothing selected, about the whole design. Its pointer button points at one
// element first: the next click on a board picks it for the ask. Enter sends, Escape closes. Under
// the box, "Earlier requests" lists what was asked of the agent on this design, each with how it
// was answered and its Undo. The answer comes as every answer does: said at the canvas's foot.

export function AskBar({
  about,
  pointing,
  reach,
  asks,
  work,
  presses,
  onPoint,
  onClear,
  onSend,
  onOpen,
  onAgain,
  onClose,
  unsent,
}: {
  /** What the ask is about, in words: an element (`h1 · Your orders`), a whole board, what was drawn. None: the whole design. */
  about: string | undefined
  /** The next click on a board picks the element the ask is about. */
  pointing: boolean
  /** The session the ask goes to, and what sending does to it. */
  reach: Reach | undefined
  /** What was asked of the agent on this design, the newest first. */
  asks: readonly DesignAsk[]
  /** The agent is at work on the design's asks now, or an ask is on its way to it. */
  work: Pick<AskWork, 'waking'> | undefined
  /** What is done with the answers of a comment's thread; without it, they are read only. */
  presses: ((id: string) => AnswerPresses) | undefined
  onPoint: () => void
  /** Forget what the ask is about: it is about the whole design again. */
  onClear: () => void
  onSend: (text: string) => Promise<{ ok: true } | { ok: false; error: string }>
  /** Open an earlier request's comment, its thread beside its pin. */
  onOpen: (id: string) => void
  /** Ask an earlier request again, in its thread: one the agent ended without answering. */
  onAgain: ((id: string, text: string) => void) | undefined
  onClose: () => void
  /** What was typed and not sent ({@link useUnsent}). */
  unsent?: Map<string, string> | undefined
}) {
  const [text, setText] = useUnsent(unsent, 'ask')
  const [earlier, setEarlier] = useState(false)
  const { busy, error, run } = useAction()
  const field = useGrowing(text)
  // The words are typed at once, and again once an element was pointed at.
  useEffect(() => {
    if (!pointing) field.current?.focus({ preventScroll: true })
  }, [pointing, about, field])
  const send = () => {
    if (!text.trim() || busy) return
    void run(() => onSend(text.trim()).then(sent => (sent.ok && setText(''), sent)), 'Could not ask the agent')
  }
  return (
    <section
      data-ask-bar
      aria-label="Ask the agent"
      onPointerDown={event => event.stopPropagation()}
      onKeyDown={event => {
        // Escape closes it, wherever in it the keyboard is; no key typed in it is a tool's.
        event.stopPropagation()
        if (event.key !== 'Escape') return
        event.preventDefault()
        onClose()
      }}
      className="flex w-[min(36rem,calc(100vw-2rem))] cursor-default flex-col rounded-lg bg-card shadow-md ring-1 ring-hairline"
    >
      {earlier && (
        <ul aria-label="Earlier requests" className="max-h-64 min-h-0 divide-y divide-border overflow-y-auto border-b border-border">
          {asks.length === 0 ? (
            <li className="px-3 py-2 text-xs text-muted-foreground">No requests yet.</li>
          ) : (
            asks.map(ask => <AskLine key={`${ask.comment.id}:${ask.word}`} ask={ask} work={work} onOpen={() => onOpen(ask.comment.id)} onAgain={onAgain && (() => onAgain(ask.comment.id, ask.text))} presses={presses} />)
          )}
        </ul>
      )}
      <div className="flex items-end gap-1.5 p-2">
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Point at an element" aria-pressed={pointing} onClick={onPoint} className={cn('shrink-0', pointing && 'bg-accent text-accent-foreground')} />}>
            <MousePointerClick aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipContent>Point at the element your request is about</TooltipContent>
        </Tooltip>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {(about !== undefined || pointing) && (
            <span data-ask-about className="flex max-w-full min-w-0 items-center gap-0.5 self-start rounded-sm bg-primary/10 py-0.5 pr-0.5 pl-1.5 text-xs font-medium text-primary">
              <span className="min-w-0 truncate">{pointing ? 'Click an element on a board…' : about}</span>
              <button type="button" aria-label={pointing ? 'Stop pointing' : 'Ask about the whole design'} onClick={onClear} className="focus-ring shrink-0 rounded-sm p-0.5 hover:bg-primary/20">
                <X aria-hidden className="size-3" />
              </button>
            </span>
          )}
          <Textarea
            ref={field}
            value={text}
            onChange={event => setText(event.target.value)}
            onKeyDown={event => sendsOnEnter(event, send)}
            rows={1}
            placeholder="Describe a change"
            aria-label="Describe a change"
            className="max-h-40 min-h-0 resize-none border-0 bg-transparent px-1 py-1 text-sm shadow-none focus-visible:ring-0"
          />
        </div>
        <Tooltip>
          <TooltipTrigger render={<Button size="icon-sm" aria-label="Ask" disabled={busy || !text.trim()} onClick={send} className="shrink-0 rounded-full" />}>{busy ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <ArrowUp aria-hidden className="size-3.5" />}</TooltipTrigger>
          <TooltipContent>{reach ? `Goes to ${reach.name}. ${reach.words}` : 'Ask the agent'}</TooltipContent>
        </Tooltip>
      </div>
      {error && (
        <p role="alert" className="px-3 pb-1 text-xs text-danger">
          <CodeWords text={error} />
        </p>
      )}
      <div className="flex items-center gap-2 border-t border-border px-2 py-1 text-xs text-muted-foreground">
        <button type="button" aria-expanded={earlier} onClick={() => setEarlier(!earlier)} className="focus-ring flex items-center gap-0.5 rounded-sm px-1 py-0.5 hover:text-foreground">
          Earlier requests{asks.length > 0 ? ` · ${asks.length}` : ''}
          <ChevronRight aria-hidden className={cn('size-3 transition-transform', earlier && '-rotate-90')} />
        </button>
        <span className="ml-auto min-w-0 truncate">{about === undefined && !pointing ? 'About the whole design' : null}</span>
        <kbd className="shrink-0 font-sans">Enter sends · Esc closes</kbd>
      </div>
    </section>
  )
}
