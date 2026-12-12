import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn, useModuleHost, usePolled, type UiMessageProps } from '@openagt/ui/module'
import { sentAsk, type SentAsk } from '../src/ask.js'
import { asksOf, type Asked, type Comment, type SeenComment } from '../src/thread.js'
import { designsClient } from './lib/client.js'
import { commentPath } from './lib/route.js'

// A comment on a design sent to the agent, as the session's Log shows it (`chat.message`): one
// short row, "Asked in <design> ›", in place of everything the agent was sent. Opened, the
// person's words and the agent's answer to them, and a link back to the comment on the design.

/** How the row starts, by what was sent: an ask, a reply in its thread, a call for a different try. */
const LEAD: Record<SentAsk['kind'], string> = { ask: 'Asked in', reply: 'Replied in', rethink: 'Asked for a different try in' }

/** Which of a thread's asks a message was: of its kind, the one nearest in time; the last of its kind when no time is known. */
export function askOf(comment: Comment, sent: Pick<SentAsk, 'kind'>, at: string | undefined): Asked | undefined {
  const asks = asksOf(comment).filter(each => (sent.kind === 'ask' ? each.word === -1 : each.word !== -1 && (each.rethink === true) === (sent.kind === 'rethink')))
  if (at === undefined) return asks.at(-1)
  const far = (ask: Asked) => Math.abs(Date.parse(ask.at) - Date.parse(at))
  return [...asks].sort((a, b) => far(a) - far(b))[0]
}

/** The row of a message this module sent; nothing for any other, which the chat draws itself. */
export function AskRow({ projectId, working, text, at }: UiMessageProps) {
  const sent = sentAsk(text)
  return sent ? <Row sent={sent} projectId={projectId} working={working} at={at} /> : null
}

function Row({ sent, projectId, working, at }: { sent: SentAsk; projectId: string; working: boolean; at: string | undefined }) {
  const host = useModuleHost()
  const [open, setOpen] = useState(false)
  // The thread is read once the row is opened, and again while the agent works, so its answer comes.
  const { value: comments } = usePolled<SeenComment[] | undefined>(() => (open ? designsClient(host).comments(projectId, { folder: sent.folder }) : Promise.resolve(undefined)), undefined, open && working ? 3_000 : null, [projectId, sent.folder, open])
  const comment = comments?.find(each => each.id === sent.id)
  const answer = comment ? askOf(comment, sent, at)?.answer?.reply : undefined
  const path = commentPath(sent.folder, sent.id)
  return (
    <div data-design-ask={sent.id} className="flex min-w-0 flex-1 flex-col items-end font-sans text-sm">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="focus-ring flex max-w-full min-w-0 items-center gap-1 rounded-sm py-0.5 text-muted-foreground hover:text-foreground">
        <span className="shrink-0">{LEAD[sent.kind]}</span>{' '}
        <span className="truncate font-medium text-foreground">{sent.title}</span>
        <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="mt-1.5 flex w-full max-w-[80%] flex-col gap-2 rounded-lg bg-(--sent) px-3 py-2 text-left text-foreground">
          {sent.kind !== 'rethink' && <p className="whitespace-pre-wrap break-words">{sent.words}</p>}
          {sent.kind === 'rethink' && <p className="whitespace-pre-wrap break-words text-muted-foreground">“{sent.words}”, a different way</p>}
          <div className="border-t border-border pt-2">
            <p className="text-xs text-muted-foreground">{answer ? (answer.undone ? 'The agent answered, undone since' : 'The agent answered') : comments === undefined ? 'Reading the answer…' : comment ? 'No answer yet' : 'The comment was deleted'}</p>
            {answer && <p className="mt-0.5 whitespace-pre-wrap break-words">{answer.text}</p>}
          </div>
          {(comment || comments === undefined) && (
            <a
              href={host.pageHref('designs', path, projectId)}
              onClick={event => {
                if (event.metaKey || event.ctrlKey || event.shiftKey) return
                event.preventDefault()
                host.openPage('designs', path, projectId)
              }}
              className="flex items-center self-start text-xs text-primary hover:underline"
            >
              Open the comment
              <ChevronRight aria-hidden className="size-3" />
            </a>
          )}
        </div>
      )}
    </div>
  )
}
