import type { By, ChoiceRequest, KeptImage, QuestionAnswered } from '@openagt/hooks'
import { Fragment, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CalendarClock, Check, CircleX, Copy, PencilLine, TriangleAlert } from 'lucide-react'
import { byOpenAgent, whoWords } from '../../src/client.js'
import { useImageStore } from '../lib/box-images.js'
import { formatClock } from '../lib/format-date.js'
import type { SentWith } from '../lib/session-log.js'
import { DaemonDown } from '../lib/use-daemon-health.js'
import type { NewsItem, SchedulerNews } from '../lib/scheduler-message.js'
import { capitalized, cn } from '../lib/utils.js'
import { ImageTiles } from './ImageTiles.js'
import { Markdown } from './Markdown.js'
import { GitHubMark } from './TeamSignIn.js'
import { Caret, OpenChevron } from './ToolCalls.js'

// The chat's messages: the person's (sent, or waiting for the agent to read it), the agent's
// replies, and a question's answer.

/**
 * A question the person did not answer in its card but wrote a message instead of: one grey line,
 * as Claude Code on the web folds it, `Asked "Background"  Replied in chat`, opening to the question.
 * Named by its header, else by the question itself.
 */
export function PassedChoice({ choice, footer }: { choice: ChoiceRequest; footer?: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="min-w-0 flex-1 font-sans text-sm text-muted-foreground">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex max-w-full min-w-0 items-center gap-1.5 py-0.5 text-left hover:text-foreground">
        <span className="truncate">Asked “{choice.header ?? choice.title}”</span>
        <span className="shrink-0">Replied in chat</span>
        <Caret open={open} />
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col gap-1.5">
          <div>{choice.title}</div>
          {footer}
        </div>
      )}
    </div>
  )
}

/**
 * The message being written: its words as they arrive, each block of it coming in out of nothing, as T3 Code writes one.
 * Drawn as a finished reply is ({@link Reply}), so the finished message takes its place without a jump.
 */
export function Writing({ text }: { text: string }) {
  return (
    <div className="min-w-0 flex-1 font-sans text-foreground">
      <Markdown text={text} fade />
    </div>
  )
}

/**
 * The agent's reply, whole, as Markdown, in the page's own font rather than the log's. The image files it names that the run's log kept (`images`) are drawn from this
 * computer's copies, each by its address as the message wrote it.
 */
export function Reply({ text, images }: { text: string; images?: readonly KeptImage[] | undefined }) {
  const store = useImageStore()
  const shown = useMemo(() => (store && images !== undefined && images.length > 0 ? Object.fromEntries(images.flatMap(image => (image.path !== undefined ? [[image.path, store.option.src(image.name)]] : []))) : undefined), [store, images])
  return (
    <div className="min-w-0 flex-1 font-sans text-foreground">
      <Markdown text={text} {...(shown !== undefined ? { images: shown } : {})} />
    </div>
  )
}

/** A button that copies a message, as Claude Code on the web has one under each message: a check for a beat once copied, then the copy icon again. */
function CopyMessage({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      aria-label={copied ? 'Copied' : 'Copy this message'}
      title={copied ? 'Copied' : 'Copy this message'}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => {
            setCopied(true)
            clearTimeout(timer.current)
            timer.current = setTimeout(() => setCopied(false), 1500)
          },
          () => undefined,
        )
      }}
      className="flex size-6 items-center justify-center rounded-lg hover:bg-accent hover:text-accent-foreground"
    >
      {copied ? <Check className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />}
    </button>
  )
}

/** When a message was said, small and grey, the whole date on hover. */
function SaidAt({ at }: { at: string }) {
  return (
    <time dateTime={at} title={new Date(at).toLocaleString()} className="text-xs tabular-nums">
      {formatClock(at)}
    </time>
  )
}

/**
 * Under the agent's last message of a turn it finished: a button that copies it, and when it was
 * said. Under the pointer or the keyboard only, as T3 Code's is; always on a touch screen.
 */
export function ReplyFooter({ text, at }: { text: string; at?: string | undefined }) {
  return (
    <div className="flex h-6 items-center gap-2 font-sans text-muted-foreground opacity-0 transition-opacity group-focus-within/reply:opacity-100 group-hover/reply:opacity-100 pointer-coarse:opacity-100">
      <CopyMessage text={text} />
      {at !== undefined && <SaidAt at={at} />}
    </div>
  )
}

// More than this many lines, or this many characters, and the user's own message is cut short
// behind "Show more".
const PROMPT_LINES = 8
const PROMPT_CHARS = 600

// A long message, cut short: at its sixth line, as many lines as fill what a cut at a height did,
// so its next line never shows the top of its letters under the cut (a height cuts wherever the
// lines and the room between paragraphs fall), and that last line fades out into the "Show more"
// under it. The clamp counts the lines of all its paragraphs; `1lh` is a chat line (`text-chat`).
const PROMPT_CUT = 'line-clamp-6 text-chat [mask-image:linear-gradient(to_bottom,#000_calc(100%-1lh),transparent)]'

function isTall(text: string): boolean {
  return text.length > PROMPT_CHARS || text.trim().split('\n').length > PROMPT_LINES
}

/** The person's message in its box, as typed: a long one cut short, with "Show more" under it. */
function MessageBox({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false)
  const tall = isTall(text)
  return (
    <div role="group" aria-label={label} className="max-w-[85%] min-w-0 rounded-lg bg-(--sent) px-4 py-3">
      {/* A long word (an address as typed) breaks at the box's edge rather than running past it. */}
      <div className={cn('[overflow-wrap:anywhere]', tall && !open && PROMPT_CUT)}>
        <Markdown text={text} typed />
      </div>
      {tall && (
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="mt-1 text-xs text-muted-foreground hover:text-foreground">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

/** The images a message of the person's went with, by their names, as tiles in a row over its box, at its right, shown from the module that keeps them. */
function MessageImages({ images }: { images: string[] | undefined }) {
  const store = useImageStore()
  if (!store || images === undefined || images.length === 0) return null
  return <ImageTiles tiles={images.map((name, at) => ({ key: `${at}:${name}`, src: store.option.src(name) }))} className="mb-2 max-w-[80%] justify-end" />
}

// A question and the answer the person gave it, in place of the sentence the agent was resumed
// with: a box as wide as the question's card was, the question and the answer under it in grey, as
// Claude Code on the web keeps an answered question. A skipped one says so where the answer would be.
// The questions answered with it (`next`) follow it in the same box, each with its answer.
// `sent`: what OpenAgent sent the agent with it, its own words for the answer first (#2527).
export function Answer({ question, answer, next = [], sent }: QuestionAnswered & { next?: QuestionAnswered[] | undefined; sent?: SentWith | undefined }) {
  const box = (
    <div role="group" aria-label="Your answer" className="flex w-full max-w-140 flex-col gap-0.5 rounded-lg px-4 py-2 font-sans text-sm ring-1 ring-border">
      {[{ question, ...(answer !== undefined ? { answer } : {}) }, ...next].map((each, at) => (
        <Fragment key={at}>
          <div className={cn('font-medium text-foreground', at > 0 && 'mt-2')}>{each.question}</div>
          {each.answer !== undefined ? <div className="text-muted-foreground">{each.answer}</div> : <div className="italic text-muted-foreground">Skipped</div>}
        </Fragment>
      ))}
    </div>
  )
  if (sent === undefined) return box
  return (
    <div className="flex w-full min-w-0 flex-col items-start">
      {box}
      <SentWithMessage sent={sent} className="items-start" />
    </div>
  )
}

// A message sent while the agent works that it has not read yet, as Claude Code on the web keeps
// one: a bubble as a sent message's, and under it, at its right, in the place and the look of a
// sent message's line of its time and copy, when the agent reads it, a small Send now, and on hover
// the copy and Cancel and edit. Nothing is drawn to the left of the bubble (2026-12-03). A message
// queued for after the turn (⌘Enter) is not in the chat: the bar over the message box keeps it
// (`QueuedBar.tsx`).
export function WaitingPrompt({ text, waiting, images }: { text: string; waiting: Waiting; images?: string[] | undefined }) {
  const down = useContext(DaemonDown)
  return (
    <div className="group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground bubble-in">
      <MessageImages images={images} />
      <MessageBox text={text} label="Your message, waiting" />
      {/* Its line, under the bubble as a sent message's is: when the agent reads it and Send now always, the copy and Cancel and edit while the pointer is on it, and always to a finger. */}
      <div role="group" aria-label="Waiting message" className="mt-1.5 flex h-6 max-w-full items-center justify-end gap-1 text-muted-foreground">
        <span className="shrink-0 px-1 text-xs leading-6">{waiting.next ? 'Starts the next turn' : "Read at the agent's next step"}</span>
        {waiting.onSendNow && (
          <button
            type="button"
            onClick={waiting.onSendNow}
            disabled={down || waiting.sendingNow}
            title="The agent reads the messages waiting now; what it runs goes on in the background"
            className="shrink-0 rounded-md px-1.5 text-xs leading-6 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
          >
            {waiting.sendingNow ? 'Sending…' : 'Send now'}
          </button>
        )}
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/prompt:opacity-100 pointer-coarse:opacity-100">
          <CopyMessage text={text} />
          {waiting.onEdit && (
            <button type="button" aria-label="Cancel and edit message" title="Cancel and edit message" onClick={waiting.onEdit} disabled={down} className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground disabled:opacity-50">
              <PencilLine className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>
      {waiting.refused && <p role="alert" className="text-xs text-danger">{waiting.refused}</p>}
    </div>
  )
}

// The user's own message: a soft box on the right, as Markdown in the page's font. No label says
// whose it is; the place and the box do. A long one is cut short with "Show more" under it. The
// time it was sent and its copy sit under the box and show while the pointer is on the message;
// their line is always there, so nothing moves when they show.
// `sent`: what OpenAgent sent the agent with this message besides the person's words, folded under the box.
// `images`: the images it went with, by their names, as tiles in a row over the box, at its right;
// shown from the module that keeps them; one this computer no longer keeps (a record from another
// computer) says so on its tile.
// `fresh`: a message just sent, which slides in where it lands, as Claude Code on the web's does.
// `from`: who sent it, when that is someone else than the person the session is for, named
// over it with their picture.
export function Prompt({ text, at, sent, images, fresh = false, from }: { text: string; at?: string | undefined; sent?: SentWith | undefined; images?: string[] | undefined; fresh?: boolean; from?: By | undefined }) {
  return (
    <div className={`group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground ${fresh ? 'bubble-in' : ''}`}>
      {from !== undefined && <SentBy by={from} />}
      <MessageImages images={images} />
      <MessageBox text={text} label={from !== undefined ? `Message from ${whoWords(from)}` : 'Your message'} />
      {sent !== undefined && <SentWithMessage sent={sent} />}
      {/* When it was sent and a copy of it, under the box, shown while the pointer is on the
          message, and always to a finger. */}
      <div className="mt-1 flex h-6 items-center gap-2 pr-1 text-muted-foreground opacity-0 transition-opacity focus-within:opacity-100 group-hover/prompt:opacity-100 pointer-coarse:opacity-100">
        {at !== undefined && <SaidAt at={at} />}
        <CopyMessage text={text} />
      </div>
    </div>
  )
}

/** A message the working agent has not read yet, read at its next step, and what can be done with it. */
export interface Waiting {
  /** Send now: the agent reads it, and every message waiting with it, at once. */
  onSendNow?: (() => void) | undefined
  /** Send now is on its way. */
  sendingNow?: boolean | undefined
  /** Why the run refused the last Send now. */
  refused?: string | undefined
  /** Cancel and edit: it goes back into the box. */
  onEdit?: (() => void) | undefined
  /** The turn ended before the agent read it: it is the prompt the run goes on with, as one queued for after the turn is. */
  next?: boolean | undefined
}

/** A waiting message, as the feed is given it. */
export interface WaitingMessage extends Waiting {
  id: string
  text: string
  /** The images it goes with, by the names the dashboard kept them under. */
  images?: string[] | undefined
}

// What OpenAgent sent the agent with a message, after it, folded, since it can be long; opened,
// the text after the person's words as the agent read it, then the skills it was given, each by the
// name and the line its harness lists it by.
function SentWithMessage({ sent, className }: { sent: SentWith; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={cn('mt-1 flex max-w-[80%] min-w-0 flex-col items-end text-xs text-muted-foreground', className)}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex items-center gap-1 hover:text-foreground">
        <span>Sent with this message</span>
        <OpenChevron open={open} className="h-3.5 w-3.5 shrink-0" />
      </button>
      {open && <SentText sent={sent} />}
    </div>
  )
}

/** What was sent the agent, opened: its text as the agent read it, then the skills it was given. */
function SentText({ sent }: { sent: SentWith }) {
  const text = sentText(sent)
  return (
    <div className="mt-1 flex max-h-80 w-full flex-col gap-2 overflow-auto rounded-lg border border-border px-3 py-2 text-left text-xs text-muted-foreground">
      {text !== '' && <pre className="whitespace-pre-wrap break-words font-mono text-foreground">{text}</pre>}
      {sent.skills !== undefined && (
        <section aria-label="Skills">
          <h4 className="font-medium text-foreground">Skills</h4>
          <ul className="mt-0.5 flex flex-col gap-1">
            {sent.skills.map(skill => (
              <li key={skill.name}>
                <span className="font-mono text-foreground">{skill.name}</span>
                {skill.description !== undefined && <span>: {skill.description}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

const sentText = (sent: SentWith): string => [sent.said, sent.attached, sent.added].filter(part => part !== undefined).join('\n\n')

// The scheduler's message: a comment, a red check, a conflict or a new issue from GitHub, as it started the session,
// went on with an ended one, or was handed to one at work. In its bubble each thing it brought
// (`news`), a thin line between two: a small grey line of who, what and where, the place a link, then their words;
// GitHub's red checks and conflict of a thread under one line, each with its red or yellow mark.
// What was written for the agent around them is not in the bubble. Under it one line says the scheduler ran its
// automation's command (`command`, without its slash), or started the session with it (`started`), "Scheduler" alone
// for a message of no command; a press on it opens the whole text the agent was sent (`sent`), and its time shows
// beside it on hover. A text not read as such things is shown as it was sent (`text`); none when it is the command.
// Words the agent was handed before and has not cleared, said again as its ended session is woken for them, are no
// news, no bubble: a small line says them, `Still owed: @suleimansh's comment on #2725 ↗`, linking to them; it takes
// the place of the scheduler's line when the message brought nothing else.

export function SchedulerMessage({ news, text, sent, command, at, started, fresh = false }: { news: SchedulerNews | undefined; text: string; sent: SentWith; command: string | undefined; at?: string | undefined; started: boolean; fresh?: boolean }) {
  const [open, setOpen] = useState(false)
  const items = news?.items.filter(item => item.kind !== 'owed') ?? []
  const owed = news?.items.filter(item => item.kind === 'owed') ?? []
  // A wake for owed words alone: their line is the message's.
  const owedOnly = news !== undefined && items.length === 0
  return (
    <div className={`group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground ${fresh ? 'bubble-in' : ''}`}>
      {news !== undefined ? (
        items.length > 0 && (
          <div role="group" aria-label="Message from the scheduler" className="flex max-w-[85%] min-w-0 flex-col divide-y divide-border rounded-lg bg-(--sent) px-4">
            {items.map((item, at) => (
              <NewsItemView key={at} item={item} />
            ))}
          </div>
        )
      ) : (
        text.trim() !== `/${command}` && <MessageBox text={text} label="Message from the scheduler" />
      )}
      {owed.length > 0 && !owedOnly && <StillOwed owed={owed} className="mt-1 pr-1" />}
      <div className="mt-1 flex min-h-6 max-w-full items-center gap-2 pr-1 text-muted-foreground">
        <div className="flex shrink-0 items-center gap-2 opacity-0 transition-opacity focus-within:opacity-100 group-hover/prompt:opacity-100 pointer-coarse:opacity-100">
          {at !== undefined && <SaidAt at={at} />}
          <CopyMessage text={sentText(sent)} />
        </div>
        {owedOnly ? (
          <>
            <StillOwed owed={owed} />
            <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label="The whole text the agent was sent" title="The whole text the agent was sent" className="shrink-0 hover:text-foreground">
              <OpenChevron open={open} className="size-3.5 shrink-0" />
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} title="The whole text the agent was sent" className="flex items-center gap-1.5 text-xs whitespace-nowrap hover:text-foreground">
            <CalendarClock aria-hidden className="size-3.5 shrink-0" />
            <span>
              {started ? 'Scheduler started this session' : 'Scheduler'}
              {command !== undefined && (
                <>
                  {started ? ' with ' : ' ran '}
                  <span className="font-mono">/{command}</span>
                </>
              )}
            </span>
            <OpenChevron open={open} className="size-3.5 shrink-0" />
          </button>
        )}
      </div>
      {open && (
        <div className="flex w-full max-w-[85%] min-w-0">
          <SentText sent={sent} />
        </div>
      )}
    </div>
  )
}

/**
 * The small grey line of words the agent still owes: `Still owed: @suleimansh's comment on #2725 ↗`, each a link to
 * them, their words on its hover.
 */
function StillOwed({ owed, className }: { owed: Extract<NewsItem, { kind: 'owed' }>[]; className?: string }) {
  return (
    <p className={cn('flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground', className)}>
      <CalendarClock aria-hidden className="size-3.5 shrink-0" />
      <span>Still owed:</span>
      {owed.map((item, at) => {
        const what = `@${item.login}'s ${item.of === 'comment' || item.of === 'line comment' || item.of === 'review' ? `${item.of} on` : item.of} ${item.place.label}`
        const words = [item.place.path, item.body].filter(part => part !== undefined && part !== '').join('\n')
        return (
          <span key={at} className="min-w-0 [overflow-wrap:anywhere]">
            {item.place.url !== undefined ? (
              <a href={item.place.url} target="_blank" rel="noreferrer" title={words || undefined} className="hover:text-foreground hover:underline">
                {what} ↗
              </a>
            ) : (
              <span title={words || undefined}>{what}</span>
            )}
            {at < owed.length - 1 && ','}
          </span>
        )
      })}
    </p>
  )
}

/** One thing the scheduler brought: its small grey line, then its words. */
function NewsItemView({ item }: { item: Exclude<NewsItem, { kind: 'owed' }> }) {
  const place = item.place.url ? (
    <a href={item.place.url} target="_blank" rel="noreferrer" title={item.place.path} className="min-w-0 truncate hover:text-foreground hover:underline">
      {item.place.label}
    </a>
  ) : (
    <span className="min-w-0 truncate" title={item.place.path}>
      {item.place.label}
    </span>
  )
  const body = item.kind === 'words' ? item.body : item.kind === 'pushed' ? `[${item.sha}](${item.url}) ${item.headline}` : undefined
  return (
    <div className="py-3">
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {item.kind === 'github' || item.kind === 'changed' || (item.kind === 'merged' && item.login === undefined) ? (
          <>
            <GitHubMark className="size-4 shrink-0" />
            <span className="shrink-0">{item.kind === 'changed' ? 'Changed on GitHub ·' : item.kind === 'merged' ? 'Merged on GitHub ·' : 'GitHub'}</span>
          </>
        ) : item.kind === 'merged' ? (
          <>
            <img src={`https://github.com/${item.login}.png?size=32`} alt="" className="size-4 shrink-0 rounded-full" />
            <span className="shrink-0">@{item.login} merged</span>
          </>
        ) : (
          <>
            <img src={`https://github.com/${item.login}.png?size=32`} alt="" className="size-4 shrink-0 rounded-full" />
            <span className="shrink-0">
              @{item.login} {item.kind === 'pushed' ? 'pushed to' : item.kind === 'issue' ? 'opened' : item.did}
            </span>
          </>
        )}
        {place}
      </div>
      {body !== undefined && body !== '' && <NewsWords text={body} />}
      {/* An issue's title, as GitHub shows it: plain words. */}
      {(item.kind === 'issue' || item.kind === 'changed' || item.kind === 'merged') && <div className="mt-1 text-chat [overflow-wrap:anywhere]">{item.title}</div>}
      {item.kind === 'merged' &&
        item.tickets.map((ticket, at) => (
          <div key={at} className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            Closes the ticket {ticket}
          </div>
        ))}
      {item.kind === 'github' && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {item.lines.map((line, at) => (
            <li key={at} className="flex items-start gap-1.5">
              {/* A red check is red, a conflict yellow: centered on the first line of its words, a line of the chat's text (`1lh` of its size, not of the bubble's small one). */}
              <span className="flex h-[1lh] shrink-0 items-center text-chat">{line.what === 'check' ? <CircleX aria-label="Failed" className="size-3.5 text-danger" /> : <TriangleAlert aria-label="Conflict" className="size-3.5 text-warning" />}</span>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <Markdown text={line.text} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A thing's words, as Markdown: a long one cut short, with "Show more" under it, as the person's message is. */
function NewsWords({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const tall = isTall(text)
  return (
    <div className="mt-1">
      <div className={cn('[overflow-wrap:anywhere]', tall && !open && PROMPT_CUT)}>
        <Markdown text={text} />
      </div>
      {tall && (
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="mt-1 text-xs text-muted-foreground hover:text-foreground">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

/** Who sent a message, over it: their picture and name, as GitHub has them. OpenAgent is named by why it sent it. */
function SentBy({ by }: { by: By }) {
  const avatar = byOpenAgent(by) ? undefined : by.avatar
  return (
    <div className="mb-1 flex items-center gap-1.5 pr-1 text-xs text-muted-foreground" title={byOpenAgent(by) ? undefined : `@${by.login}`}>
      {avatar !== undefined && <img src={avatar} alt="" className="size-4 rounded-full" />}
      <span>{capitalized(whoWords(by))}</span>
    </div>
  )
}
