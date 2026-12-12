import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button, cn } from '@openagt/ui/module'
import type { Design } from '../src/design.js'
import { owed, type Comment } from '../src/thread.js'
import { CommentCard } from './CommentCard.js'
import type { Sent } from './lib/comments.js'
import type { People } from './lib/people.js'

// The comments of a design open, beside its canvas: every comment as its card, the newest first,
// the ones owed an answer, or the notes alone; the one open shows its thread and a box to reply in.

type Shown = 'all' | 'owed' | 'notes'

export function CommentsPanel({
  comments,
  design,
  people,
  open,
  onOpen,
  onReply,
  onPointed,
  onClose,
}: {
  comments: readonly Comment[]
  design: Design | undefined
  people: People
  open: string | undefined
  onOpen: (id: string | undefined) => void
  onReply: (id: string, text: string) => Promise<Sent>
  /** The comment whose card is pointed at, or none. */
  onPointed?: (id: string | undefined) => void
  onClose: () => void
}) {
  const [shown, setShown] = useState<Shown>('all')
  const list = useRef<HTMLDivElement>(null)
  const counts = { all: comments.length, owed: comments.filter(owed).length, notes: comments.filter(comment => comment.kind === 'note').length }
  const kept = [...comments].reverse().filter(comment => (shown === 'owed' ? owed(comment) : shown === 'notes' ? comment.kind === 'note' : true))

  // The comment opened from its pin comes into view.
  useEffect(() => {
    if (open === undefined) return
    const card = [...(list.current?.querySelectorAll<HTMLElement>('[data-comment]') ?? [])].find(each => each.dataset['comment'] === open)
    card?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [open])

  return (
    <aside aria-label="Comments" className="flex w-90 shrink-0 flex-col border-l border-border bg-background max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-30 max-md:w-full max-md:shadow-lg">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 className="text-sm font-semibold">Comments</h2>
        <div role="radiogroup" aria-label="Which comments" className="ml-auto flex gap-0.5 text-xs">
          {(['all', 'owed', 'notes'] as const).map(each => (
            <button key={each} type="button" role="radio" aria-checked={shown === each} onClick={() => setShown(each)} className={cn('focus-ring rounded-md px-2 py-1', shown === each ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}>
              {each === 'all' ? 'All' : each === 'owed' ? 'Owed' : 'Notes'} <span className="tabular-nums opacity-70">{counts[each]}</span>
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close the comments" onClick={onClose}>
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      <div ref={list} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {kept.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">
            {comments.length === 0 ? 'No comment yet. Pick an element or draw on a board, then Ask the agent, or leave a sticky note.' : 'None here.'}
          </p>
        ) : (
          kept.map(comment => <CommentCard key={comment.id} comment={comment} design={design} people={people} open={comment.id === open} onOpen={() => onOpen(comment.id === open ? undefined : comment.id)} onReply={text => onReply(comment.id, text)} onPointed={pointed => onPointed?.(pointed ? comment.id : undefined)} />)
        )}
      </div>
    </aside>
  )
}
