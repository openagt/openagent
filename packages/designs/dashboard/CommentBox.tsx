import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, Loader2, X } from 'lucide-react'
import { Button, Textarea, cn, useAction } from '@openagt/ui/module'
import { marksSvg, type Mark } from '../src/thread.js'
import { marksBounds } from './lib/annotate.js'

// The box a comment is written in, beside what it is about (a drawing, an element, a board), as
// claude.ai's canvas has it: what it is about, the words, and a checked "Ask the agent", which
// sends it to the session that made the design, as claude.ai's "@Claude" queues it for Claude.
// Unchecked, it is a note for people, and wakes nobody. The tick and the @agent chip at the start
// of the words are one thing said twice: the chip taken out (Backspace at the start of the words,
// or a press on it) unticks the box, a tick puts it back, and so does typing "@agent" first.

/** The chip that says a comment is for the agent, as it is typed. */
export const AGENT_CHIP = '@agent'

/** How sending an ask reaches the session it goes to, in a few words. */
export type Reach = { name: string; words: string } | undefined

export function CommentBox({
  label,
  boardTitle,
  state,
  marks,
  reach,
  ask: asking,
  canAsk,
  style,
  onSend,
  onClose,
}: {
  /** What it is about: "Drawing", the element, the whole board, the canvas. */
  label: string
  /** The board it is on, when the label does not say it. */
  boardTitle: string | undefined
  state: string | undefined
  /** What was drawn, which goes with it. */
  marks: readonly Mark[]
  reach: Reach
  /** Whether "Ask the agent" starts checked. */
  ask: boolean
  /** Whether it may go to the agent: a note on the canvas, on no board, may not. */
  canAsk: boolean
  style: { left: number; top: number }
  onSend: (text: string, ask: boolean) => Promise<{ ok: true } | { ok: false; error: string }>
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [ask, setAsk] = useState(asking && canAsk)
  const { busy, error, run } = useAction()
  const send = () => run(() => onSend(text.trim(), ask), ask ? 'Could not ask the agent' : 'Could not keep the note')
  const bounds = marksBounds(marks)
  const field = useRef<HTMLTextAreaElement>(null)
  // The chip stands where the words start: their first line begins after it.
  const chip = useRef<HTMLButtonElement>(null)
  const [indent, setIndent] = useState(0)
  useLayoutEffect(() => setIndent(ask && chip.current ? chip.current.offsetWidth + 6 : 0), [ask])
  const typed = (value: string) => {
    // "@agent" typed first is the chip.
    const named = canAsk && !ask ? /^@agent\s/i.exec(value) : null
    if (named) setAsk(true)
    setText(named ? value.slice(named[0].length) : value)
  }
  const unask = () => {
    setAsk(false)
    field.current?.focus()
  }
  return (
    <div role="dialog" aria-label="Comment" data-canvas-tools onPointerDown={event => event.stopPropagation()} className="menu-surface absolute z-20 w-80 max-w-[calc(100%-1rem)] cursor-default overflow-hidden rounded-lg shadow-lg" style={style}>
      <div className="flex items-center gap-1.5 px-3 pt-3">
        <span className="inline-flex min-w-0 items-center rounded-full bg-info/10 px-2 py-px text-xs text-info">
          <span className="truncate">{label}</span>
        </span>
        {boardTitle !== undefined && (
          <span className="inline-flex min-w-0 items-center rounded-full bg-accent px-2 py-px text-xs text-muted-foreground">
            <span className="truncate">on {boardTitle}</span>
          </span>
        )}
        {state !== undefined && <span className="inline-flex shrink-0 items-center rounded-full bg-accent px-2 py-px font-mono text-xs text-muted-foreground">{state}</span>}
        <Button variant="ghost" size="icon-sm" aria-label="Close" className="-mr-1 ml-auto shrink-0" onClick={onClose}>
          <X aria-hidden className="size-3.5" />
        </Button>
      </div>
      <div className="flex gap-2 px-3 pt-2">
        <div className="relative min-w-0 flex-1">
          {ask && (
            <button ref={chip} type="button" data-agent-chip aria-label={`${AGENT_CHIP}: take it out, and it is a note for people`} onClick={unask} className="absolute top-[9px] left-[11px] rounded-sm bg-primary/10 px-1 text-sm leading-5 font-medium text-primary hover:bg-primary/20">
              {AGENT_CHIP}
            </button>
          )}
          <Textarea
            ref={field}
            autoFocus
            value={text}
            onChange={event => typed(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') onClose()
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && text.trim()) void send()
              // Backspace at the very start of the words takes the chip out.
              if (event.key === 'Backspace' && ask && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
                event.preventDefault()
                setAsk(false)
              }
            }}
            rows={3}
            aria-label="Your comment"
            placeholder={ask ? 'What should the agent change?' : 'A note for the team…'}
            className="resize-none text-sm"
            style={{ textIndent: indent }}
          />
        </div>
        {bounds && (
          <svg
            role="img"
            aria-label={`${marks.length} mark${marks.length === 1 ? '' : 's'} go with it`}
            className="size-12 shrink-0 self-start rounded-md bg-accent"
            viewBox={`${bounds.x - 8} ${bounds.y - 8} ${bounds.w + 16} ${bounds.h + 16}`}
            preserveAspectRatio="xMidYMid meet"
            dangerouslySetInnerHTML={{ __html: marksSvg(marks) }}
          />
        )}
      </div>
      <div className="mt-2 flex items-center gap-2 border-t border-border px-3 py-2">
        <label className={cn('flex min-w-0 flex-1 items-start gap-2 text-xs leading-snug', !canAsk && 'opacity-60')}>
          <input type="checkbox" checked={ask} disabled={!canAsk} onChange={event => setAsk(event.target.checked)} className="mt-0.5 size-3.5 shrink-0 accent-primary" />
          <span className="min-w-0">
            <span className="font-medium text-foreground">Ask the agent</span>
            {!canAsk ? (
              <span className="block text-muted-foreground">A note on the canvas is for people</span>
            ) : ask ? (
              <span className="block text-muted-foreground">
                {reach ? (
                  <>
                    To <span className="text-foreground">{reach.name}</span>
                    <span className="block">{reach.words}</span>
                  </>
                ) : (
                  'To the session that made the design'
                )}
              </span>
            ) : (
              <span className="block text-muted-foreground">A note for people: it wakes nobody</span>
            )}
          </span>
        </label>
        <Button size="sm" className="shrink-0" disabled={busy || !text.trim()} onClick={() => void send()}>
          {busy ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : ask ? <ArrowUp aria-hidden className="size-3.5" /> : null}
          {ask ? 'Ask' : 'Keep the note'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="px-3 pb-2 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
