import { useEffect, useRef } from 'react'
import { Check, ChevronDown, MessageCircle, X } from 'lucide-react'
import { CodeWords,
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MenuTick,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  buttonVariants,
  cn,
  formatRelative,
  useAction,
} from '@openagt/ui/module'
import { boardShort, type Design } from '../src/design.js'
import { owed, type Comment, type SeenComment } from '../src/thread.js'
import { WriterMark } from './CommentBox.js'
import type { Changed } from './lib/comments.js'
import { pictureOf, type People } from './lib/people.js'

// A design's comments, as claude.ai's canvas lists them: the Comments button's menu (show all the
// comments, hide their pins, resolve them all), and the list it opens over the canvas: a row for
// each, who wrote it, when and on which board, its words and how many replies it has, the newest
// first; a press on a row opens its thread beside its pin, the list staying open, its row marked,
// where the canvas is wide enough for both. The list says which it holds: the open
// ones, the resolved, your own, or all; the canvas pins the ones listed.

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

const firstName = (name: string) => name.split(/\s+/)[0] ?? name

/** Where a comment is, in a few words: its board's short title, the canvas, or, an ask of the whole design, that. */
const whereSaid = (comment: Comment, design: Design | undefined): string => {
  if (comment.whole) return 'The whole design'
  if (comment.board === undefined) return 'On the canvas'
  const board = design?.boards.find(each => each.file === comment.board)
  return board ? boardShort(board) : comment.board
}

/** A comment in a row: who wrote it, when and where, its words, and how many replies it has. */
export function CommentRow({ comment, design, people }: { comment: Comment; design: Design | undefined; people: People }) {
  const replies = comment.replies.length
  return (
    <span className="flex min-w-0 gap-2">
      <WriterMark name={comment.by.name} picture={pictureOf(people, comment.by)} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-xs">
          <span className="shrink-0 font-medium">{firstName(comment.by.name)}</span>
          <span className="min-w-0 truncate text-muted-foreground">
            {formatRelative(comment.made)} · {whereSaid(comment, design)}
          </span>
          {owed(comment) && <span aria-label="Waiting for the agent" className="size-1.5 shrink-0 rounded-full bg-warning" />}
        </span>
        <span className={cn('line-clamp-3 text-sm break-words whitespace-pre-wrap', comment.resolved && 'text-muted-foreground')}>{comment.text}</span>
        {replies > 0 && <span className="text-xs text-muted-foreground">{`${replies} repl${replies === 1 ? 'y' : 'ies'}`}</span>}
      </span>
    </span>
  )
}

/** The Comments button of the page's bar, and its menu. */
export function CommentsMenu({ comments, pins, onPins, onList, onResolveAll, compact = false }: { comments: readonly SeenComment[]; pins: boolean; onPins: (pins: boolean) => void; onList: () => void; onResolveAll: () => void; compact?: boolean }) {
  const owing = comments.filter(owed).length
  const open = comments.filter(comment => comment.resolved === undefined).length
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`Comments${owing > 0 ? `: ${owing} waiting for the agent` : ''}`} className={cn(buttonVariants({ variant: compact ? 'ghost' : 'outline', size: 'sm' }), 'gap-1.5 data-[popup-open]:bg-accent')}>
        <MessageCircle aria-hidden className="size-3.5" />
        {!compact && <span className="max-sm:sr-only">Comments</span>}
        {owing > 0 ? <span className="rounded-full bg-warning/15 px-1.5 text-[11px] font-semibold text-warning">{owing}</span> : comments.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">{comments.length}</span>}
        <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuItem onClick={onList}>
          <span className="flex-1">Show all comments</span>
          <span className="tabular-nums text-muted-foreground">{comments.length}</span>
        </DropdownMenuItem>
        <DropdownMenuCheckboxItem checked={!pins} onCheckedChange={(hidden: boolean) => onPins(!hidden)}>
          Hide comment pins
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={open === 0} onClick={onResolveAll}>
          Resolve all
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The list of comments, over the canvas at its top right, its own scroll. */
export function CommentsList({
  comments,
  design,
  people,
  open,
  shown,
  onShown,
  onOpen,
  onResolve,
  onPointed,
  onClose,
}: {
  comments: readonly SeenComment[]
  design: Design | undefined
  people: People
  /** The comment open, by its id: its row is marked, and comes into view. */
  open: string | undefined
  shown: Shown
  onShown: (shown: Shown) => void
  onOpen: (id: string) => void
  onResolve: (id: string, resolved: boolean) => Promise<Changed>
  /** The comment whose row is pointed at, or none: the canvas draws its marks clearly meanwhile. */
  onPointed?: ((id: string | undefined) => void) | undefined
  onClose: () => void
}) {
  const list = useRef<HTMLUListElement>(null)
  const count = (each: Shown) => comments.filter(comment => keeps(each, comment)).length
  const kept = [...comments].reverse().filter(comment => keeps(shown, comment))
  const resolving = useAction()
  // The comment open comes into view.
  useEffect(() => {
    if (open === undefined) return
    const row = [...(list.current?.querySelectorAll<HTMLElement>('[data-comment]') ?? [])].find(each => each.dataset['comment'] === open)
    row?.scrollIntoView?.({ block: 'nearest' })
  }, [open])
  return (
    <section data-canvas-tools aria-label="All comments" onPointerDown={event => event.stopPropagation()} className="menu-surface absolute top-2 right-2 z-30 flex max-h-[calc(100%-1rem)] w-80 max-w-[calc(100%-1rem)] cursor-default flex-col overflow-hidden rounded-lg shadow-lg">
      <div className="flex shrink-0 items-center gap-1 border-b border-border py-1.5 pr-1.5 pl-3">
        <h2 className="text-sm font-semibold">All comments</h2>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`Which comments: ${SHOWN.find(each => each.shown === shown)!.label}`} className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'ml-auto gap-1 data-[popup-open]:bg-accent')}>
            {SHOWN.find(each => each.shown === shown)!.label} <span className="tabular-nums text-muted-foreground">{count(shown)}</span>
            <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuRadioGroup value={shown} onValueChange={(to: string) => onShown(to as Shown)}>
              {SHOWN.map(each => (
                <DropdownMenuRadioItem key={each.shown} value={each.shown}>
                  <span className="flex-1">{each.label}</span>
                  <span className="tabular-nums text-muted-foreground">{count(each.shown)}</span>
                  <MenuTick on={each.shown === shown} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon-sm" aria-label="Close the comments" onClick={onClose}>
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      {kept.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">{comments.length === 0 ? 'No comments yet. To add one, pick the comment tool (C), then click an element of a board.' : 'No comments match.'}</p>
      ) : (
        <ul ref={list} className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
          {kept.map(comment => (
            <li key={comment.id} data-comment={comment.id} aria-current={comment.id === open ? 'true' : undefined} onPointerEnter={() => onPointed?.(comment.id)} onPointerLeave={() => onPointed?.(undefined)} className={cn('relative', comment.id === open && 'bg-accent/60')}>
              <button type="button" onClick={() => onOpen(comment.id)} className="focus-ring block w-full px-3 py-2 pr-10 text-left hover:bg-accent/40">
                <CommentRow comment={comment} design={design} people={people} />
              </button>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={comment.resolved ? 'Open again' : 'Resolve'}
                      disabled={resolving.busy}
                      onClick={() => void resolving.run(() => onResolve(comment.id, comment.resolved === undefined), 'Could not change the comment')}
                      className={cn('absolute top-1.5 right-1.5 size-7', comment.resolved ? 'text-success' : 'text-muted-foreground')}
                    />
                  }
                >
                  <Check aria-hidden className="size-4" />
                </TooltipTrigger>
                <TooltipContent>{comment.resolved ? 'Open it again' : 'Resolve'}</TooltipContent>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
      {resolving.error && (
        <p role="alert" className="shrink-0 px-3 py-2 text-xs text-danger">
          <CodeWords text={resolving.error} />
        </p>
      )}
    </section>
  )
}
