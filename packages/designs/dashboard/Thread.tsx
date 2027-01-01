import { useState, type CSSProperties } from 'react'
import { ArrowUp, Check, Ellipsis, Loader2, Sparkles, X } from 'lucide-react'
import { CodeWords, Button, ConfirmDialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Textarea, Tooltip, TooltipContent, TooltipTrigger, buttonVariants, cn, formatRelative, useAction } from '@openagt/ui/module'
import { asksOf, owed, type Asked, type Reply, type SeenComment } from '../src/thread.js'
import { AnswerActions, type AnswerPresses } from './AnswerActions.js'
import { AGENT_CHIP, CHIP, sendsOnEnter, useGrowing, useUnsent, WriterMark } from './CommentBox.js'
import type { Changed, Sent } from './lib/comments.js'
import { sessionName } from './lib/list.js'
import { pictureOf, type People } from './lib/people.js'
import { BoardWords } from './BoardWords.js'

// A comment's thread, as claude.ai's canvas opens one beside its pin: a head with who wrote it and
// when, its tick that resolves it (anyone may, and opens it again), its "…" (its words changed by
// who wrote it, deleted by who may) and ✕; the comment; each reply, the agent's in plain words by
// the session's name, with Undo, Redo and "Rethink this" in small words under an answer; and a box
// to reply in, "@agent" ready on an ask's, where Enter sends.

/** What is done with a thread beside replying in it: resolve it or open it again, change its words, delete it; and with the agent's answers in it. */
export interface ThreadPresses extends AnswerPresses {
  onResolve: (resolved: boolean) => Promise<Changed>
  onEdit: (text: string) => Promise<Changed>
  onDelete: () => Promise<Changed>
}

const firstName = (name: string) => name.split(/\s+/)[0] ?? name

/** The agent's round mark. */
export function AgentMark({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground text-background', className)}>
      <Sparkles className="size-3.5" />
    </span>
  )
}

/** Who wrote a reply, by their mark and name, and when. */
function Said({ reply, people }: { reply: Reply; people: People }) {
  const session = reply.agent && reply.by.session !== undefined ? people.sessions[reply.by.session] : undefined
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      {reply.agent ? <AgentMark /> : <WriterMark name={reply.by.name} picture={pictureOf(people, reply.by)} />}
      <span className="min-w-0 truncate font-medium">{reply.agent ? (session ? sessionName(session) : 'The agent') : firstName(reply.by.name)}</span>
      <span className="shrink-0 text-muted-foreground">{formatRelative(reply.at)}</span>
    </span>
  )
}

export function Thread({
  comment,
  people,
  style,
  onReply,
  onClose,
  presses,
  working,
  unsent,
}: {
  comment: SeenComment
  people: People
  /** The agent is at work on the design's asks now, by its session's name: an ask of this thread still waiting says so. */
  working?: string | undefined
  style?: CSSProperties
  /** Reply in it; without it, it is read only. */
  onReply?: ((text: string) => Promise<Sent>) | undefined
  onClose: () => void
  presses?: ThreadPresses | undefined
  /** What was typed and not sent ({@link useUnsent}). */
  unsent?: Map<string, string> | undefined
}) {
  const [text, setText] = useUnsent(unsent, comment.id)
  const { busy, error, run } = useAction()
  const field = useGrowing(text)
  const send = () => {
    if (!onReply || !text.trim() || busy) return
    void run(async () => {
      const sent = await onReply(text.trim())
      if (sent.ok) setText('')
      return sent.ok ? { ok: true as const } : sent
    }, 'Could not reply')
  }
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
  const ask = comment.kind === 'ask'
  const close = (event: { key: string; preventDefault: () => void }) => {
    if (event.key !== 'Escape') return false
    event.preventDefault()
    onClose()
    return true
  }
  return (
    <section
      data-canvas-tools
      data-thread={comment.id}
      aria-label={`Thread: ${comment.text.slice(0, 60)}`}
      onPointerDown={event => event.stopPropagation()}
      className="menu-surface absolute z-30 flex w-80 max-w-[calc(100%-1rem)] cursor-default flex-col overflow-hidden rounded-lg shadow-lg"
      style={style}
    >
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-1">
        <WriterMark name={comment.by.name} picture={pictureOf(people, comment.by)} />
        <span className="min-w-0 truncate text-xs font-medium">{firstName(comment.by.name)}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {formatRelative(comment.made)}
          {comment.edited !== undefined && ' · edited'}
        </span>
        <span className="ml-auto flex shrink-0 items-center">
          {presses && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={comment.resolved ? 'Open again' : 'Resolve'}
                    aria-pressed={comment.resolved !== undefined}
                    disabled={changing.busy}
                    onClick={() => void changing.run(() => presses.onResolve(comment.resolved === undefined), 'Could not change the comment')}
                    className={cn('size-7', comment.resolved && 'text-success')}
                  />
                }
              >
                <Check aria-hidden className="size-4" />
              </TooltipTrigger>
              <TooltipContent>{comment.resolved ? `Resolved by ${firstName(comment.resolved.by.name)}: open it again` : 'Resolve'}</TooltipContent>
            </Tooltip>
          )}
          {presses && (comment.mine || comment.removable) && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="More" className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'size-7 data-[popup-open]:bg-accent')}>
                <Ellipsis aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {comment.mine && <DropdownMenuItem onClick={() => setEditing(comment.text)}>Edit</DropdownMenuItem>}
                {comment.removable && <DropdownMenuItem onClick={() => setDeleting(true)}>Delete</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="Close the thread" onClick={onClose} className="size-7">
            <X aria-hidden className="size-4" />
          </Button>
        </span>
      </div>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-3 pb-3">
        {editing === null ? (
          <p className={cn('pl-8 text-sm whitespace-pre-wrap break-words', comment.resolved && 'text-muted-foreground')}>{comment.text}</p>
        ) : (
          <div className="space-y-2">
            <Textarea
              autoFocus
              value={editing}
              onChange={event => setEditing(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setEditing(null)
                  return
                }
                sendsOnEnter(event, () => void (editing.trim() && save()))
              }}
              rows={2}
              aria-label="Comment text"
              className="resize-none text-sm"
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button size="sm" disabled={changing.busy || !editing.trim()} onClick={() => void save()}>
                Save
              </Button>
            </div>
          </div>
        )}
        {changing.error && (
          <p role="alert" className="text-xs text-danger">
            <CodeWords text={changing.error} />
          </p>
        )}
        {comment.replies.length > 0 && (
          <ul aria-label="Replies" className="flex flex-col gap-3">
            {comment.replies.map((reply, at) => (
              <li key={at} className="flex flex-col gap-1">
                <Said reply={reply} people={people} />
                <p className={cn('pl-8 text-sm whitespace-pre-wrap break-words', (reply.rethink || reply.undone) && 'text-muted-foreground')}>{reply.agent ? <BoardWords text={reply.text} /> : reply.text}</p>
                {presses && answered.has(at) && (
                  <span className="pl-8">
                    <AnswerActions ask={answered.get(at)!} rethink={answered.get(at) === asks.at(-1) && comment.resolved === undefined} presses={presses} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {/* An ask still waiting: the agent at work on it, as the reply it will be; else that an answer is owed. */}
        {owed(comment) &&
          (working !== undefined ? (
            <span data-working role="status" className="flex flex-col gap-1">
              <span className="flex min-w-0 items-center gap-2 text-xs">
                <AgentMark />
                <span className="min-w-0 truncate font-medium">{working}</span>
                <span className="shrink-0 text-muted-foreground">now</span>
              </span>
              <span className="text-shimmer pl-8 text-sm">Working…</span>
            </span>
          ) : (
            <span data-owed className="flex items-center gap-2 text-xs text-muted-foreground">
              <AgentMark className="opacity-60" />
              Not answered
            </span>
          ))}
      </div>
      {onReply && editing === null && (
        <div className="shrink-0 border-t border-border px-3 py-2">
          <div className="flex items-end gap-2">
            <div className="relative min-w-0 flex-1">
              {ask && (
                <span aria-hidden className={cn(CHIP, 'pointer-events-none')}>
                  {AGENT_CHIP}
                </span>
              )}
              <Textarea
                ref={field}
                value={text}
                onChange={event => setText(event.target.value)}
                onKeyDown={event => close(event) || sendsOnEnter(event, send)}
                rows={1}
                aria-label={ask ? 'Reply to the agent' : 'Reply'}
                placeholder={ask ? '' : 'Reply'}
                className="min-h-0 resize-none border-0 bg-transparent px-0 py-1.5 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
                style={ask ? { textIndent: 58 } : undefined}
              />
            </div>
            <Button size="icon-sm" aria-label="Send the reply" disabled={busy || !text.trim()} onClick={send} className="size-6 shrink-0 rounded-full">
              {busy ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <ArrowUp aria-hidden className="size-3.5" />}
            </Button>
          </div>
          {error && (
            <p role="alert" className="mt-1 text-xs text-danger">
              <CodeWords text={error} />
            </p>
          )}
        </div>
      )}
      {presses && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title="Delete this comment?"
          body={comment.replies.length > 0 ? 'Its replies are deleted too, forever. What the agent changed stays.' : 'It is deleted forever, for everyone.'}
          confirmLabel="Delete"
          confirmBusyLabel="Deleting…"
          onConfirm={presses.onDelete}
          fallbackError="Could not delete the comment"
        />
      )}
    </section>
  )
}
