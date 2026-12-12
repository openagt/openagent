import { useState, type ReactNode } from 'react'
import { ArrowUp, Check, CheckCheck, Ellipsis, Loader2, StickyNote } from 'lucide-react'
import { AgentRanOn, Button, ConfirmDialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, PersonMark, Textarea, Tooltip, TooltipContent, TooltipTrigger, buttonVariants, cn, formatRelative, useAction } from '@openagt/ui/module'
import { boardShort, type Design } from '../src/design.js'
import { asksOf, owed, type Asked, type Comment, type Reply, type SeenComment } from '../src/thread.js'
import { AnswerActions, type AnswerPresses } from './AnswerActions.js'
import type { Changed, Sent } from './lib/comments.js'
import { sessionName } from './lib/list.js'
import { pictureOf, type People } from './lib/people.js'

// A comment as a card, in the look of a session's card in the sidebar's Log (its hover card): what
// it says first, then a line of where it stands (an answer owed, answered, a note) with its chips
// (the element, the board's view, the drawing), its thread, and a foot naming who wrote it. The
// comments panel lists them, and a pin's hover card is one. In the panel, a thread is resolved by
// its tick (anyone may, and opens it again), and its "…" changes its words (who wrote it) or
// deletes it (who wrote it, and the team's owner), as claude.ai's canvas has them on a thread.
// Under each answer of the agent's: Undo, which takes that answer's change, and only it, out of the boards,
// and on the last one "Rethink this", which asks the agent for a different try.

/** Where a comment stands, in a word and a mark. */
export function standing(comment: Comment): { word: string; tone: 'owed' | 'answered' | 'note' | 'resolved' } {
  if (comment.resolved) return { word: 'Resolved', tone: 'resolved' }
  if (comment.kind === 'note') return { word: 'Note · wakes nobody', tone: 'note' }
  return owed(comment) ? { word: 'Answer owed', tone: 'owed' } : { word: 'Answered', tone: 'answered' }
}

/** A comment's mark: amber while owed an answer, a tick once answered, a note's yellow. */
export function StandingMark({ comment, className }: { comment: Comment; className?: string }) {
  const { tone } = standing(comment)
  if (tone === 'resolved') return <CheckCheck aria-hidden className={cn('size-3.5 shrink-0 text-muted-foreground', className)} />
  if (tone === 'note') return <StickyNote aria-hidden className={cn('size-3.5 shrink-0 text-amber-500', className)} />
  if (tone === 'answered') return <Check aria-hidden className={cn('size-3.5 shrink-0 text-success', className)} />
  return <span aria-hidden className={cn('size-2 shrink-0 rounded-full bg-warning', className)} />
}

function Chip({ children, mono }: { children: ReactNode; mono?: boolean }) {
  return <span className={cn('inline-flex max-w-full items-center gap-1 rounded-full bg-accent px-2 py-px text-xs text-muted-foreground', mono && 'font-mono')}>{<span className="truncate">{children}</span>}</span>
}

/** The card's top: what it says, where it stands, and its chips. `room`: its words leave room at their right for the card's presses. */
function Head({ comment, design, room = false }: { comment: Comment; design: Design | undefined; room?: boolean }) {
  const board = design?.boards.find(each => each.file === comment.board)
  const { word } = standing(comment)
  return (
    <span className="block space-y-2 px-3 py-3">
      <span data-card="name" className={cn('block text-sm font-medium whitespace-pre-wrap break-words', room && 'pr-14', comment.resolved && 'text-muted-foreground')}>
        {comment.text}
      </span>
      <span data-card="state" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <StandingMark comment={comment} />
        {word} · {formatRelative(comment.resolved?.at ?? comment.replies.at(-1)?.at ?? comment.made)}
        {comment.edited !== undefined && ' · edited'}
      </span>
      <span role="list" className="flex flex-wrap gap-1.5 pt-0.5">
        <Chip>{comment.board === undefined ? 'On the canvas' : comment.element ? comment.element.label : comment.marks.length > 0 ? `On ${board ? boardShort(board) : comment.board}` : `The whole of ${board ? boardShort(board) : comment.board}`}</Chip>
        {board && comment.element && <Chip>{boardShort(board)}</Chip>}
        {comment.state !== undefined && <Chip mono>{comment.state}</Chip>}
        {comment.marks.length > 0 && <Chip>{`Drawing · ${comment.marks.length} mark${comment.marks.length === 1 ? '' : 's'}`}</Chip>}
      </span>
    </span>
  )
}

/** The foot: who wrote it, and where it went. */
function Foot({ comment, people }: { comment: Comment; people: People }) {
  const to = comment.sessions?.at(-1)
  const session = to !== undefined ? people.sessions[to] : undefined
  return (
    <span data-card="foot" className="flex items-center gap-3 border-t border-border px-3 py-2">
      <PersonMark email={comment.by.email ?? comment.by.login} name={comment.by.name} picture={pictureOf(people, comment.by)} className="size-7" />
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-sm">{comment.by.name.split(/\s+/)[0]}</span>
        <span className="truncate text-xs text-muted-foreground">{comment.kind === 'note' ? 'For people' : to !== undefined ? `To ${session ? sessionName(session) : 'its session'}` : 'Not sent yet'}</span>
      </span>
    </span>
  )
}

/** A pin's hover card: the comment's top and foot, its thread a count. */
export function CommentHover({ comment, design, people }: { comment: Comment; design: Design | undefined; people: People }) {
  return (
    <span className="block w-75 max-w-[calc(100vw-2rem)]">
      <Head comment={comment} design={design} />
      {comment.replies.length > 0 && <span className="block px-3 pb-2 text-xs text-muted-foreground">{`${comment.replies.length} repl${comment.replies.length === 1 ? 'y' : 'ies'} · click to read`}</span>}
      <Foot comment={comment} people={people} />
    </span>
  )
}

/**
 * A reply: a person's by their picture and first name; the agent's by its session's name and what
 * ran it, as the sidebar Log's session card says it (the model by its maker's logo, how hard it thought).
 */
function ReplyLine({ reply, design, people, children }: { reply: Reply; design: Design | undefined; people: People; children?: ReactNode }) {
  const session = reply.agent && reply.by.session !== undefined ? people.sessions[reply.by.session] : undefined
  return (
    <li className="space-y-1">
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {reply.agent ? (
          <>
            <span className="min-w-0 truncate font-medium text-foreground">{session ? sessionName(session) : 'The agent'}</span>
            {session && <AgentRanOn driver={session.driver} model={session.model} effort={session.effort} className="text-muted-foreground" />}
          </>
        ) : (
          <>
            <PersonMark email={reply.by.email ?? reply.by.login} name={reply.by.name} picture={pictureOf(people, reply.by)} className="size-5" />
            <span className="font-medium text-foreground">{reply.by.name.split(/\s+/)[0]}</span>
          </>
        )}
        <span className="shrink-0">· {formatRelative(reply.at)}</span>
      </span>
      <p className={cn('text-sm whitespace-pre-wrap break-words', (reply.rethink || reply.undone) && 'text-muted-foreground', reply.undone && 'line-through decoration-muted-foreground/50')}>{reply.text}</p>
      {reply.changed && reply.changed.length > 0 && (
        <span className="flex flex-wrap gap-1.5">
          {reply.changed.map(file => {
            const board = design?.boards.find(each => each.file === file)
            return <Chip key={file}>{`Changed ${board ? boardShort(board) : file}`}</Chip>
          })}
        </span>
      )}
      {children}
    </li>
  )
}

/** What is done with a thread beside replying in it: resolve it or open it again, change its words, delete it; and with the agent's answers in it. */
export interface ThreadPresses extends AnswerPresses {
  onResolve: (resolved: boolean) => Promise<Changed>
  onEdit: (text: string) => Promise<Changed>
  onDelete: () => Promise<Changed>
}

/**
 * A comment in the comments panel: its card, its replies under it, as they come, and once it is
 * open, a box to reply in. A reply to an ask goes to the agent, which owes an answer again; one to a note wakes nobody.
 * With `presses`, its tick resolves it and its "…" edits or deletes it, each only where the person may.
 */
export function CommentCard({
  comment,
  design,
  people,
  open,
  onOpen,
  onReply,
  onPointed,
  presses,
}: {
  comment: SeenComment
  design: Design | undefined
  people: People
  open: boolean
  onOpen: () => void
  onReply: (text: string) => Promise<Sent>
  /** The pointer came onto the card, or left it: the canvas draws its marks clearly meanwhile. */
  onPointed?: (pointed: boolean) => void
  presses?: ThreadPresses | undefined
}) {
  const [text, setText] = useState('')
  const { busy, error, run } = useAction()
  const send = () =>
    run(async () => {
      const sent = await onReply(text)
      if (sent.ok) setText('')
      return sent.ok ? { ok: true as const } : sent
    }, 'Could not reply')
  // Its words being changed: what the box holds; null while they are only read.
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const changing = useAction()
  const save = () =>
    changing.run(async () => {
      const saved = await presses!.onEdit(editing ?? '')
      if (saved.ok) setEditing(null)
      return saved
    }, 'Could not change the comment')
  // The ask each answer of the agent's answers, by the answer's place among the replies.
  const asks = asksOf(comment)
  const answered = new Map<number, Asked>(asks.flatMap(ask => (ask.answer ? [[ask.answer.at, ask] as const] : [])))
  return (
    <article data-comment={comment.id} aria-current={open ? 'true' : undefined} onPointerEnter={() => onPointed?.(true)} onPointerLeave={() => onPointed?.(false)} className={cn('menu-surface relative overflow-hidden rounded-lg', open && 'ring-2 ring-primary/40')}>
      {editing === null ? (
        <button type="button" onClick={onOpen} aria-expanded={open} className="focus-ring block w-full text-left">
          <Head comment={comment} design={design} room={presses !== undefined} />
        </button>
      ) : (
        <div className="space-y-2 px-3 py-3">
          <Textarea
            autoFocus
            value={editing}
            onChange={event => setEditing(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') setEditing(null)
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && editing.trim()) void save()
            }}
            rows={3}
            aria-label="The comment's words"
            className="resize-none text-sm"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button size="sm" disabled={changing.busy || !editing.trim()} onClick={() => void save()}>
              Save
            </Button>
          </div>
        </div>
      )}
      {presses && editing === null && (
        <div className="absolute top-2 right-2 flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={comment.resolved ? 'Open again' : 'Resolve'}
                  aria-pressed={comment.resolved !== undefined}
                  disabled={changing.busy}
                  onClick={() => void changing.run(() => presses.onResolve(comment.resolved === undefined), 'Could not resolve the comment')}
                  className={cn(comment.resolved && 'text-success')}
                />
              }
            >
              <Check aria-hidden className="size-4" />
            </TooltipTrigger>
            <TooltipContent>{comment.resolved ? `Resolved by ${comment.resolved.by.name.split(/\s+/)[0]}: open it again` : 'Resolve'}</TooltipContent>
          </Tooltip>
          {(comment.mine || comment.removable) && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="More" className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'data-[popup-open]:bg-accent')}>
                <Ellipsis aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {comment.mine && <DropdownMenuItem onClick={() => setEditing(comment.text)}>Edit</DropdownMenuItem>}
                {comment.removable && <DropdownMenuItem onClick={() => setDeleting(true)}>Delete</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
      {presses && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title="Delete this comment?"
          body={comment.replies.length > 0 ? 'Its thread goes with it. What the agent changed for it stays.' : 'It is gone for everyone on the design.'}
          confirmLabel="Delete"
          confirmBusyLabel="Deleting…"
          onConfirm={presses.onDelete}
          fallbackError="Could not delete the comment"
        />
      )}
      {changing.error && (
        <p role="alert" className="px-3 pb-2 text-xs text-danger">
          {changing.error}
        </p>
      )}
      {comment.replies.length > 0 && (
        <ul aria-label="Replies" className="space-y-3 border-t border-border px-3 py-3">
          {comment.replies.map((reply, at) => (
            <ReplyLine key={at} reply={reply} design={design} people={people}>
              {presses && answered.has(at) && <AnswerActions ask={answered.get(at)!} rethink={answered.get(at) === asks.at(-1) && comment.resolved === undefined} presses={presses} />}
            </ReplyLine>
          ))}
        </ul>
      )}
      {open && (
        <div className="border-t border-border px-3 py-2">
          <div className="flex items-end gap-2">
            <Textarea
              value={text}
              onChange={event => setText(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && text.trim()) void send()
              }}
              rows={1}
              aria-label={comment.kind === 'ask' ? 'Reply to the agent' : 'Reply'}
              placeholder={comment.kind === 'ask' ? 'Reply to the agent…' : 'Reply…'}
              className="min-h-8 resize-none py-1.5 text-sm"
            />
            <Button size="icon-sm" aria-label="Send the reply" disabled={busy || !text.trim()} onClick={() => void send()}>
              {busy ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <ArrowUp aria-hidden className="size-3.5" />}
            </Button>
          </div>
          {error && (
            <p role="alert" className="mt-1 text-xs text-danger">
              {error}
            </p>
          )}
        </div>
      )}
      <Foot comment={comment} people={people} />
    </article>
  )
}
