import { useEffect, useRef } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger, MenuTick, buttonVariants, cn } from '@openagt/ui/module'
import type { Design } from '../src/design.js'
import type { SeenComment } from '../src/thread.js'
import { CommentCard } from './CommentCard.js'
import type { Changed, Sent } from './lib/comments.js'
import type { People } from './lib/people.js'

// The comments of a design open, beside its canvas: every comment as its card, the newest first,
// and a menu over them, as claude.ai's canvas has one: which are listed (the open ones, the
// resolved, your own, or all), and whether their pins show on the canvas. The canvas pins the ones
// listed. The one open shows its thread and a box to reply in.

/** Which comments are listed, and pinned on the canvas: the open ones, the resolved, your own, or all. */
export type Shown = 'open' | 'resolved' | 'mine' | 'all'

const SHOWN: readonly { shown: Shown; label: string }[] = [
  { shown: 'open', label: 'Open' },
  { shown: 'resolved', label: 'Resolved' },
  { shown: 'mine', label: 'Mine' },
  { shown: 'all', label: 'All' },
]

/** Whether a comment is one of those `shown` lists. */
export function keeps(shown: Shown, comment: SeenComment): boolean {
  if (shown === 'all') return true
  if (shown === 'mine') return comment.mine === true
  return (comment.resolved !== undefined) === (shown === 'resolved')
}

export function CommentsPanel({
  comments,
  design,
  people,
  open,
  onOpen,
  onReply,
  onPointed,
  onClose,
  shown,
  onShown,
  pins,
  onPins,
  onResolve,
  onEdit,
  onDelete,
  onUndo,
  onRethink,
}: {
  comments: readonly SeenComment[]
  design: Design | undefined
  people: People
  open: string | undefined
  onOpen: (id: string | undefined) => void
  onReply: (id: string, text: string) => Promise<Sent>
  /** The comment whose card is pointed at, or none. */
  onPointed?: (id: string | undefined) => void
  onClose: () => void
  /** Which comments are listed. */
  shown: Shown
  onShown: (shown: Shown) => void
  /** Whether the comments' pins show on the canvas. */
  pins: boolean
  onPins: (pins: boolean) => void
  onResolve: (id: string, resolved: boolean) => Promise<Changed>
  onEdit: (id: string, text: string) => Promise<Changed>
  onDelete: (id: string) => Promise<Changed>
  /** Undo an answer of the agent's in a thread, by its place among the replies, or take the undo back. */
  onUndo: (id: string, reply: number, undone: boolean) => Promise<Changed>
  /** Ask the agent for a different try at a thread's last ask. */
  onRethink: (id: string) => Promise<Sent>
}) {
  const list = useRef<HTMLDivElement>(null)
  const count = (each: Shown) => comments.filter(comment => keeps(each, comment)).length
  const kept = [...comments].reverse().filter(comment => keeps(shown, comment))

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
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`Which comments: ${SHOWN.find(each => each.shown === shown)!.label}`} className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'ml-auto gap-1 data-[popup-open]:bg-accent')}>
            {SHOWN.find(each => each.shown === shown)!.label} <span className="tabular-nums text-muted-foreground">{count(shown)}</span>
            <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuRadioGroup value={shown} onValueChange={(to: string) => onShown(to as Shown)}>
              {SHOWN.map(each => (
                <DropdownMenuRadioItem key={each.shown} value={each.shown}>
                  <span className="flex-1">{each.label}</span>
                  <span className="tabular-nums text-muted-foreground">{count(each.shown)}</span>
                  <MenuTick on={each.shown === shown} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={pins} onCheckedChange={(on: boolean) => onPins(on)}>
              Pins on the canvas
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon-sm" aria-label="Close the comments" onClick={onClose}>
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      <div ref={list} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {kept.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">{comments.length === 0 ? 'No comment yet. Take the comment tool (C), then click an element of a board, or drag to draw on it.' : 'None here.'}</p>
        ) : (
          kept.map(comment => (
            <CommentCard
              key={comment.id}
              comment={comment}
              design={design}
              people={people}
              open={comment.id === open}
              onOpen={() => onOpen(comment.id === open ? undefined : comment.id)}
              onReply={text => onReply(comment.id, text)}
              onPointed={pointed => onPointed?.(pointed ? comment.id : undefined)}
              presses={{ onResolve: resolved => onResolve(comment.id, resolved), onEdit: text => onEdit(comment.id, text), onDelete: () => onDelete(comment.id), onUndo: (reply, undone) => onUndo(comment.id, reply, undone), onRethink: () => onRethink(comment.id) }}
            />
          ))
        )}
      </div>
    </aside>
  )
}
