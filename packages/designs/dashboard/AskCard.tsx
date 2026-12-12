import { useState } from 'react'
import { ArrowUp, Loader2, Sparkles, StickyNote, X } from 'lucide-react'
import { Button, Textarea, cn, useAction } from '@openagt/ui/module'
import type { PickedElement } from '../src/bridge.js'
import { marksSvg, type Mark } from '../src/thread.js'
import { marksBounds } from './lib/annotate.js'

// The card an ask or a sticky note is written in, by what it is about: the element picked (or the
// whole board), the board's view, what was drawn as a small picture, the words, and, for an ask,
// the session it goes to and what sending does to it (wakes it, or starts a new one).

/** How sending an ask reaches the session it goes to, in a few words. */
export type Reach = { name: string; words: string } | undefined

export function AskCard({
  kind,
  element,
  boardTitle,
  state,
  marks,
  reach,
  style,
  onSend,
  onClose,
}: {
  kind: 'ask' | 'note'
  element: PickedElement | undefined
  /** The board it is on; none for a note on the canvas. */
  boardTitle: string | undefined
  state: string | undefined
  marks: readonly Mark[]
  reach: Reach
  style: { left: number; top: number }
  onSend: (text: string) => Promise<{ ok: true } | { ok: false; error: string }>
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const { busy, error, run } = useAction()
  const send = () => run(() => onSend(text.trim()), kind === 'ask' ? 'Could not ask the agent' : 'Could not keep the note')
  const bounds = marksBounds(marks)
  const ask = kind === 'ask'
  return (
    <div
      role="dialog"
      aria-label={ask ? 'Ask the agent' : 'Sticky note'}
      data-canvas-tools
      onPointerDown={event => event.stopPropagation()}
      className={cn('absolute z-20 w-90 max-w-[calc(100%-1rem)] cursor-default overflow-hidden rounded-lg shadow-lg', ask ? 'menu-surface' : 'bg-amber-100 text-amber-950 ring-1 ring-amber-300 dark:bg-amber-200')}
      style={style}
    >
      <div className="flex items-center gap-2 px-3 pt-3">
        {ask ? <Sparkles aria-hidden className="size-3.5" /> : <StickyNote aria-hidden className="size-3.5" />}
        <span className="text-sm font-medium">{ask ? 'Ask the agent' : 'Sticky note · for people, it wakes nobody'}</span>
        <Button variant="ghost" size="icon-sm" aria-label="Close" className="ml-auto" onClick={onClose}>
          <X aria-hidden className="size-3.5" />
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5 px-3 pt-2">
        {boardTitle === undefined ? (
          <span className="inline-flex max-w-full items-center rounded-full bg-amber-950/10 px-2 py-px text-xs">On the canvas</span>
        ) : (
          <>
            <span className={cn('inline-flex max-w-full items-center rounded-full px-2 py-px text-xs', ask ? 'bg-info/10 text-info' : 'bg-amber-950/10')}>
              <span className="truncate">{element?.label ?? 'The whole board'}</span>
            </span>
            <span className={cn('inline-flex max-w-full items-center rounded-full px-2 py-px text-xs', ask ? 'bg-accent text-muted-foreground' : 'bg-amber-950/10')}>
              <span className="truncate">on {boardTitle}</span>
            </span>
          </>
        )}
        {state !== undefined && <span className={cn('inline-flex items-center rounded-full px-2 py-px font-mono text-xs', ask ? 'bg-accent text-muted-foreground' : 'bg-amber-950/10')}>{state}</span>}
      </div>
      <div className="px-3 pt-2">
        <Textarea
          autoFocus
          value={text}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape') onClose()
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && text.trim()) void send()
          }}
          rows={3}
          aria-label={ask ? 'What to change' : 'The note'}
          placeholder={ask ? 'What should change?' : 'A note for the team…'}
          className={cn('resize-none text-sm', !ask && 'border-amber-400/60 bg-amber-50/60')}
        />
      </div>
      {bounds && (
        <div className="flex items-center gap-3 px-3 pt-2">
          <svg aria-hidden className="h-10 w-16 shrink-0 rounded-md border border-border bg-background" viewBox={`${bounds.x - 8} ${bounds.y - 8} ${bounds.w + 16} ${bounds.h + 16}`} preserveAspectRatio="xMidYMid meet" dangerouslySetInnerHTML={{ __html: marksSvg(marks, Math.max(2, (bounds.w + bounds.h) / 60)) }} />
          <span className="text-xs leading-snug opacity-75">
            {`${marks.length} mark${marks.length === 1 ? '' : 's'} go with it`}
            {ask && <>, as a picture of the board</>}
          </span>
        </div>
      )}
      <div className={cn('mt-3 flex items-center gap-2 border-t px-3 py-2', ask ? 'border-border' : 'border-amber-300')}>
        {ask && reach && (
          <span className="min-w-0 flex-1 text-xs leading-snug text-muted-foreground">
            To <span className="text-foreground">{reach.name}</span>
            <br />
            {reach.words}
          </span>
        )}
        {!ask && <span className="flex-1" />}
        <Button size="sm" className="ml-auto" disabled={busy || !text.trim()} onClick={() => void send()}>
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
