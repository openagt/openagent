import { useState, type ReactNode } from 'react'
import { ArrowUp, Check, Loader2, StickyNote } from 'lucide-react'
import { Button, PersonMark, Textarea, cn, formatRelative, useAction } from '@openagt/ui/module'
import { boardShort, type Design } from '../src/design.js'
import { owed, type Comment, type Reply } from '../src/thread.js'
import type { Sent } from './lib/comments.js'
import type { SessionNames } from './lib/list.js'

// A comment as a card, in the look of a session's card in the sidebar's Log (its hover card): what
// it says first, then a line of where it stands (an answer owed, answered, a note) with its chips
// (the element, the board's view, the drawing), its thread, and a foot naming who wrote it. The
// comments panel lists them, and a pin's hover card is one.

/** Where a comment stands, in a word and a mark. */
export function standing(comment: Comment): { word: string; tone: 'owed' | 'answered' | 'note' } {
  if (comment.kind === 'note') return { word: 'Note · wakes nobody', tone: 'note' }
  return owed(comment) ? { word: 'Answer owed', tone: 'owed' } : { word: 'Answered', tone: 'answered' }
}

/** A comment's mark: amber while owed an answer, a tick once answered, a note's yellow. */
export function StandingMark({ comment, className }: { comment: Comment; className?: string }) {
  const { tone } = standing(comment)
  if (tone === 'note') return <StickyNote aria-hidden className={cn('size-3.5 shrink-0 text-amber-500', className)} />
  if (tone === 'answered') return <Check aria-hidden className={cn('size-3.5 shrink-0 text-success', className)} />
  return <span aria-hidden className={cn('size-2 shrink-0 rounded-full bg-warning', className)} />
}

function Chip({ children, mono }: { children: ReactNode; mono?: boolean }) {
  return <span className={cn('inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2 py-px text-xs text-muted-foreground', mono && 'font-mono')}>{<span className="truncate">{children}</span>}</span>
}

/** The card's top: what it says, where it stands, and its chips. */
function Head({ comment, design }: { comment: Comment; design: Design | undefined }) {
  const board = design?.boards.find(each => each.file === comment.board)
  const { word } = standing(comment)
  return (
    <span className="block space-y-2 px-3 py-3">
      <span data-card="name" className="block text-sm font-medium whitespace-pre-wrap break-words">
        {comment.text}
      </span>
      <span data-card="state" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <StandingMark comment={comment} />
        {word} · {formatRelative(comment.replies.at(-1)?.at ?? comment.made)}
      </span>
      <span role="list" className="flex flex-wrap gap-1.5 pt-0.5">
        <Chip>{comment.element ? comment.element.label : `The whole of ${board ? boardShort(board) : comment.board}`}</Chip>
        {board && comment.element && <Chip>{boardShort(board)}</Chip>}
        {comment.state !== undefined && <Chip mono>{comment.state}</Chip>}
        {comment.marks.length > 0 && <Chip>{`Drawing · ${comment.marks.length} mark${comment.marks.length === 1 ? '' : 's'}`}</Chip>}
      </span>
    </span>
  )
}

/** The foot: who wrote it, and where it went. */
function Foot({ comment, sessions }: { comment: Comment; sessions: SessionNames }) {
  const to = comment.sessions?.at(-1)
  return (
    <span data-card="foot" className="flex items-center gap-3 border-t border-border px-3 py-2">
      <PersonMark email={comment.by.email} name={comment.by.name} className="size-7" />
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-sm">{comment.by.name.split(/\s+/)[0]}</span>
        <span className="truncate text-xs text-muted-foreground">{comment.kind === 'note' ? 'For people' : to !== undefined ? `To ${sessions[to] ?? 'its session'}` : 'Not sent yet'}</span>
      </span>
    </span>
  )
}

/** A pin's hover card: the comment's top and foot, its thread a count. */
export function CommentHover({ comment, design, sessions }: { comment: Comment; design: Design | undefined; sessions: SessionNames }) {
  return (
    <span className="block w-75 max-w-[calc(100vw-2rem)]">
      <Head comment={comment} design={design} />
      {comment.replies.length > 0 && <span className="block px-3 pb-2 text-xs text-muted-foreground">{`${comment.replies.length} repl${comment.replies.length === 1 ? 'y' : 'ies'} · click to read`}</span>}
      <Foot comment={comment} sessions={sessions} />
    </span>
  )
}

function ReplyLine({ reply, design, sessions }: { reply: Reply; design: Design | undefined; sessions: SessionNames }) {
  const name = reply.agent ? (reply.by.session !== undefined ? (sessions[reply.by.session] ?? 'The agent') : 'The agent') : reply.by.name.split(/\s+/)[0]
  return (
    <li className="space-y-1">
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{name}</span>
        {reply.agent && <span>· agent</span>}
        <span>· {formatRelative(reply.at)}</span>
      </span>
      <p className="text-sm whitespace-pre-wrap break-words">{reply.text}</p>
      {reply.changed && reply.changed.length > 0 && (
        <span className="flex flex-wrap gap-1.5">
          {reply.changed.map(file => {
            const board = design?.boards.find(each => each.file === file)
            return <Chip key={file}>{`Changed ${board ? boardShort(board) : file}`}</Chip>
          })}
        </span>
      )}
    </li>
  )
}

/**
 * A comment in the comments panel: its card, its replies under it, as they come, and once it is
 * open, a box to reply in. A reply to an ask goes to the agent, which owes an answer again; one to a note wakes nobody.
 */
export function CommentCard({
  comment,
  design,
  sessions,
  open,
  onOpen,
  onReply,
}: {
  comment: Comment
  design: Design | undefined
  sessions: SessionNames
  open: boolean
  onOpen: () => void
  onReply: (text: string) => Promise<Sent>
}) {
  const [text, setText] = useState('')
  const { busy, error, run } = useAction()
  const send = () =>
    run(async () => {
      const sent = await onReply(text)
      if (sent.ok) setText('')
      return sent.ok ? { ok: true as const } : sent
    }, 'Could not reply')
  return (
    <article data-comment={comment.id} aria-current={open ? 'true' : undefined} className={cn('menu-surface overflow-hidden rounded-lg', open && 'ring-2 ring-primary/40')}>
      <button type="button" onClick={onOpen} aria-expanded={open} className="focus-ring block w-full text-left">
        <Head comment={comment} design={design} />
      </button>
      {comment.replies.length > 0 && (
        <ul aria-label="Replies" className="space-y-3 border-t border-border px-3 py-3">
          {comment.replies.map((reply, at) => (
            <ReplyLine key={at} reply={reply} design={design} sessions={sessions} />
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
      <Foot comment={comment} sessions={sessions} />
    </article>
  )
}
