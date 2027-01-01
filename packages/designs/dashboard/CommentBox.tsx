import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { ArrowUp, Loader2 } from 'lucide-react'
import { CodeWords, Button, Textarea, Tooltip, TooltipContent, TooltipTrigger, cn, useAction } from '@openagt/ui/module'

// The box a comment is written in, as claude.ai's canvas has it: a pin with the writer's picture at
// the corner of what it is about, and beside it a small card: an "@agent" chip, then the words, on
// one line that grows; under them a checked "Ask the agent", which sends it to the session that made
// the design, as claude.ai's "@Claude" queues it for Claude. Unchecked, it is a note for people, and
// wakes nobody. The tick and the chip are one thing said twice: the chip taken out (Backspace at the
// start of the words, or a press on it) unticks the box, a tick puts it back, and so does typing
// "@agent" first. Enter sends, Shift+Enter starts a new line, Escape closes it.

/** The chip that says a comment is for the agent, as it is typed. */
export const AGENT_CHIP = '@agent'

/** The chip, on the first line of the words of the box it stands in: under the box's own padding (`py-1.5`), the words' size and line. */
export const CHIP = 'absolute top-1.5 left-0 rounded-sm bg-primary/10 px-1 text-sm leading-5 font-medium text-primary'

/** How sending an ask reaches the session it goes to, in a few words. */
export type Reach = { name: string; words: string } | undefined

/** Who writes: their picture, else the first letter of their name. */
export interface Me {
  name: string
  picture?: string | undefined
}

/** A person's round mark, as a comment's pin draws it: their picture, else the first letter of their name. */
export function WriterMark({ name, picture, className }: { name: string; picture?: string | undefined; className?: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary text-[11px] font-semibold text-primary-foreground', className)}>
      {picture && !broken ? <img src={picture} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-full object-cover" /> : (name.trim()[0] ?? '?').toUpperCase()}
    </span>
  )
}

/** Enter sends, Shift+Enter starts a new line: what a comment's box and a thread's reply do with a key. */
export function sendsOnEnter(event: KeyboardEvent<HTMLTextAreaElement>, send: () => void) {
  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
  event.preventDefault()
  send()
}

/** A textarea that grows with its words, from one line, up to a few. */
export function useGrowing(text: string) {
  const field = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    if (element.scrollHeight > 0) element.style.height = `${Math.min(element.scrollHeight, 160)}px`
  }, [text])
  return field
}

/** What a box holds, kept in `unsent` under `key` until it is sent: closed by Escape or a click beside it, it opens again on what was typed. */
export function useUnsent(unsent: Map<string, string> | undefined, key: string): [string, (text: string) => void] {
  const [text, setText] = useState(() => unsent?.get(key) ?? '')
  return [text, next => (unsent?.set(key, next), setText(next))]
}

export function CommentBox({
  me,
  pin,
  card,
  reach,
  ask: asking,
  canAsk,
  onSend,
  onClose,
}: {
  /** Who writes it: the pin's picture. */
  me: Me
  /** Where its pin stands, on the screen: at the corner of what it is about. */
  pin: { left: number; top: number }
  /** Where the card beside the pin stands. */
  card: CSSProperties
  /** The session an ask goes to, and what sending does to it: said on the tick, when pointed at. */
  reach: Reach
  /** Whether "Ask the agent" starts checked. */
  ask: boolean
  /** Whether it may go to the agent: a note on the canvas, on no board, may not. */
  canAsk: boolean
  onSend: (text: string, ask: boolean) => Promise<{ ok: true } | { ok: false; error: string }>
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [ask, setAsk] = useState(asking && canAsk)
  const { busy, error, run } = useAction()
  const send = () => {
    if (!text.trim() || busy) return
    void run(() => onSend(text.trim(), ask), ask ? 'Could not ask the agent' : 'Could not save the note')
  }
  const field = useGrowing(text)
  // The chip stands where the words start: their first line begins after it.
  const chip = useRef<HTMLButtonElement>(null)
  const [indent, setIndent] = useState(0)
  useLayoutEffect(() => setIndent(ask && chip.current ? chip.current.offsetWidth + 4 : 0), [ask])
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
  const tick = (
    <label className={cn('flex min-w-0 flex-1 items-center gap-1.5 text-xs', canAsk ? 'cursor-pointer' : 'opacity-60')}>
      <input type="checkbox" checked={ask} disabled={!canAsk} onChange={event => setAsk(event.target.checked)} className="size-3.5 shrink-0 accent-primary" />
      <span className="truncate">{canAsk ? 'Ask the agent' : 'Ask the agent (only on a board)'}</span>
    </label>
  )
  return (
    <>
      <span data-canvas-tools data-draft-pin className="pointer-events-none absolute z-20 -translate-y-full" style={pin}>
        <WriterMark name={me.name} picture={me.picture} className="size-7 rounded-[14px_14px_14px_3px] ring-2 ring-background shadow-md" />
      </span>
      <div
        role="dialog"
        aria-label="Comment"
        data-canvas-tools
        onPointerDown={event => event.stopPropagation()}
        // Escape closes it, from its words and from its tick alike.
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
        className="menu-surface absolute z-20 w-72 max-w-[calc(100%-1rem)] cursor-default rounded-lg shadow-lg"
        style={card}
      >
        {/* The chip stands on the words' first line: as far down as the box's own padding puts them, the same size and line. */}
        <div className="relative mx-3 mt-3">
          {ask && (
            <button ref={chip} type="button" data-agent-chip aria-label={`Remove ${AGENT_CHIP}, so that the agent is not asked`} onClick={unask} className={cn(CHIP, 'hover:bg-primary/20')}>
              {AGENT_CHIP}
            </button>
          )}
          <Textarea
            ref={field}
            autoFocus
            value={text}
            onChange={event => typed(event.target.value)}
            onKeyDown={event => {
              // Backspace at the very start of the words takes the chip out.
              if (event.key === 'Backspace' && ask && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
                event.preventDefault()
                setAsk(false)
                return
              }
              sendsOnEnter(event, send)
            }}
            rows={1}
            aria-label="Your comment"
            placeholder={ask ? '' : canAsk ? 'Add a comment' : 'Add a note'}
            className="min-h-0 resize-none border-0 bg-transparent px-0 py-1.5 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
            style={{ textIndent: indent }}
          />
        </div>
        <div className="flex items-center gap-2 px-3 pt-1 pb-2">
          {canAsk && reach ? (
            <Tooltip>
              <TooltipTrigger render={tick} />
              <TooltipContent>
                Goes to {reach.name}. {reach.words}
              </TooltipContent>
            </Tooltip>
          ) : (
            tick
          )}
          <Button size="icon-sm" aria-label={ask ? 'Ask' : 'Save the note'} className="size-6 shrink-0 rounded-full" disabled={busy || !text.trim()} onClick={send}>
            {busy ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <ArrowUp aria-hidden className="size-3.5" />}
          </Button>
        </div>
        {error && (
          <p role="alert" className="px-3 pb-2 text-xs text-danger">
            <CodeWords text={error} />
          </p>
        )}
      </div>
    </>
  )
}
