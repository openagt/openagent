import type { By, ChoiceRequest, KeptImage, ListedSkill, RunEvent } from '@openagt/hooks'
import type { BackgroundTask } from '@openagt/hooks'
import { actWords, byOpenAgent, foldScreenRows, formatRunEvent, isPerson, whoWords, type LogWindow } from '../../src/client.js'
import { isStopAct, sentBy, whoActed } from '../lib/who-acted.js'
import { answeredQuestion, type QuestionAnswered } from '@openagt/hooks'
import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import { Check, ChevronRight, CircleStop, Copy, PencilLine } from 'lucide-react'
import { pendingChoices } from '../lib/live-state.js'
import { DaemonDown } from '../lib/use-daemon-health.js'
import { callSubagents, isAgentsOwn, subagentEvents, subagentReport, subagentRows, subagentSteps, subagentWait } from '../lib/subagents.js'
import { isOpenAgentsPrompt, rowWords, type RowWords } from '../lib/row-words.js'
import { limitSwitches } from '../lib/limit-switches.js'
import { formatAge, formatClock, formatElapsed } from '../lib/format-date.js'
import { cn } from '../lib/utils.js'
import { AnsweredChoice } from './AnsweredChoice.js'
import { AskedQuestion } from './AskedQuestion.js'
import { blocksShownElsewhere, useMountedModules, withoutBlocks } from '../lib/use-modules.js'
import { Markdown } from './Markdown.js'
import { SessionLine, type SessionSetup } from './SessionLine.js'
import { lastTurnEnded, stoppedWork, turnFolds, turnParts, turnWork, type TurnFold } from '../lib/turn-fold.js'
import { usePreferences } from '../lib/preferences.js'
import { SubagentSteps } from './SubagentLine.js'
import { BackgroundLine, CallImages, Caret, Dots, LiveRow, ToolCalls, stepsImages, type CallOutput, type ToolStep } from './ToolCalls.js'
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip.js'
import { ImageTiles } from './ImageTiles.js'
import { PromptRail } from './PromptRail.js'
import { railItems, type RailRow } from '../lib/prompt-rail.js'
import { isOwnMessage } from '../lib/sent-messages.js'
import { useImageStore } from '../lib/box-images.js'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from './ui/message-scroller.js'

// Presentational event log, shared by the live stream and past-run replay. Most events render as
// their human-readable line (the same formatter the terminal uses, so a `driver` turn reads
// "· Read  src/app.ts" rather than raw JSON). Some things get special rows:
//   - The message text: the user's prompt (`driver` `start`) and the agent's reply (`driver` `text`)
//     render their raw text inline, truncated to one line when long and expanding in place on click
//     (#476/#520). The user's own prompt is a grey box on the right, as in a chat.
//   - The agent's steps between two messages (`driver` `action` and `thought`): one folded line
//     for the whole run of them (ToolCalls), opening to one line per step.
//   - Choice gates, when the log knows its project: an open gate is the question's card, answered
//     in place (AskedQuestion: the module that asks draws it), when the log knows its agent too; a
//     resolved one collapses to the AnsweredChoice ✓ card and hides its "✓ chose" line.
//   - Screens: the newest open `screen` line at an address, before the run's end, is live: its
//     line opens the pane that shows the screen. An earlier one stays its one
//     line of text, and an `ended` one is hidden.
//   - A turn's end and the spend so far are not rows, and neither is a clean end or an end waiting
//     on an answer: the agent's last message, or its question, is how such a turn ends. A stopped
//     or failed end is a row.
//   - The reply a question follows is shown whole: it is what the question asks about.
//   - Subagents: the ones the coding agent started inside its session, read off the log's
//     `subagent` events. The ones started together are one group where the first was started, each
//     a row that opens the subagent beside the chat; the call that started one, and everything it
//     said and did, are its own and no row here.
// The rows sit in one centered column, as a chat's do, with no label saying each row's kind: the
// user's turn is a box on the right, and every other row says what it is. The first of a run of
// same-kind rows carries the time its diary line was written, shown while the pointer is on the
// row, the same live, reloaded or replayed; a line written with no time shows none. Scrolling
// rides shadcn's Base UI message-scroller (#712): live follows the edge (`autoScroll`) but yields
// the moment the reader scrolls up, replay renders static from the top, and the "Jump to latest"
// chip is the scroller's own inert-when-not-scrollable button.

// The conversation text — the user's prompt and the agent's reply. Both are rendered as Markdown:
// the agent writes in Markdown, and a prompt may too.
function messageText(e: RunEvent): string | null {
  if (e.kind !== 'driver') return null
  // The prompt OpenAgent resumes a run with after it restarted, or after a usage limit, is its note, not the person's message (row-words.ts).
  if (e.event.type === 'start') return isOpenAgentsPrompt(e.event.prompt) ? null : e.event.prompt
  if (e.event.type === 'text') return e.event.text
  return null
}

/** Grouping key for a run of same-kind rows: the user's prompt stands apart from the agent's work. */
function rowGroup(e: RunEvent): string {
  if (e.kind === 'driver') return e.event.type === 'start' || e.event.type === 'steered' ? 'you' : 'agent'
  return e.kind
}

/** A message the person sent while the agent worked, as it landed between two of its steps: theirs, in the turn. */
function steeredText(e: RunEvent): string | undefined {
  return e.kind === 'driver' && e.event.type === 'steered' ? e.event.text : undefined
}

/** The later of two times, either one absent. */
function later(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) return a ?? b
  return Date.parse(a) >= Date.parse(b) ? a : b
}

/** A driver `start` opens a fresh prompt turn. */
function isTurnBoundary(e: RunEvent): boolean {
  return e.kind === 'driver' && e.event.type === 'start'
}

/**
 * Whether a row reports a failure, which reads in red (#1199). Two shapes say it: the agent (or
 * its transport) erroring mid-run, and the agent settling badly. A *stopped* run is neither, since
 * the user asked for that, and neither is a run *waiting* on the question it ended on (#1774): both
 * stay neutral rather than being coloured like a fault.
 */
function isFailure(e: RunEvent): boolean {
  if (e.kind === 'driver') return e.event.type === 'error'
  // An error the agent reported itself (#1500) is a failure like any other: the log already has
  // one red lane, and a second vocabulary for the same thing would only make both quieter.
  if (e.kind === 'error') return true
  return e.kind === 'end' && !e.ok && !e.stopped && !e.waiting && !e.paused
}

/** The row's colour: a failure is red (#1199), and everything else keeps the muted log tone. */
function rowTone(e: RunEvent): string {
  return isFailure(e) ? 'text-danger' : ''
}

/**
 * The row's box. A failure is a painted block (#1508), findable from the scrollbar's distance, at a
 * whisper of alpha so the text keeps its contrast. It stands on the chat's column, its words 16 inside,
 * as the chat's cards and the person's messages do: its edges line up with theirs, on a phone and a
 * desktop alike. Every other row carries the same -mx/px pair, so its hover band and its words keep
 * the column.
 */
function rowBox(e: RunEvent): string {
  return isFailure(e) ? 'rounded-lg bg-danger/10 px-4 py-2' : '-mx-1.5 rounded-sm px-1.5'
}

/**
 * The log in its turns, each opened by its prompt (#1170): what a run writes before its first
 * prompt is the first turn's, under it, so the log reads as "what I asked, then everything that
 * followed". A later turn stays where it happened. A message being sent is its turn's prompt
 * already, where its own line will stand: first in a run with no prompt yet, else last. `cut`: the
 * events are not the log from its first line (`EventList`'s `before`).
 */
function inTurns(events: RunEvent[], sent: RunEvent | undefined, cut = false): RunEvent[] {
  // Lines that start after the log's first are no run's opening: what stands before their first prompt is the end of the turn before it.
  const at = cut ? 0 : events.findIndex(isTurnBoundary)
  if (at < 0) return sent === undefined ? events : [sent, ...events]
  const turns = at === 0 ? events : [events[at]!, ...events.slice(0, at), ...events.slice(at + 1)]
  return sent === undefined ? turns : [...turns, sent]
}

/**
 * A question the person did not answer in its card but wrote a message instead of: one grey line,
 * as Claude Code on the web folds it, `Asked "Background"  Replied in chat`, opening to the question.
 * Named by its header, else by the question itself.
 */
function PassedChoice({ choice, footer }: { choice: ChoiceRequest; footer?: ReactNode }) {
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

/** The one gate every question of a run's diary is to the chat. */
const RUN_GATE = 'question'

/** The gate a question is to the chat: its own id, or, for a question of the run's diary (whose id is its line's time), the run's one gate. */
function chatGate(choice: { id: string; at?: string | undefined }): string {
  return choice.id === choice.at ? RUN_GATE : choice.id
}

/** A question's row: answered through its gate (`pick`), passed by with a message instead (`passed`), or still waiting for its answer. */
type ChoiceRow = { choice: ChoiceRequest; pick?: string | readonly string[]; passed?: true }

/**
 * Fold the log's choice traffic: which gates are a ✓ card, and which lines are no row.
 *
 * Only the LAST firing of a gate id is special — `pendingChoices` replaces a re-fired gate in
 * place, so an earlier firing is history and keeps its text. An open gate (no resolution, no
 * `end` after it) is the question's card, asked in the flow. A resolved one collapses to the ✓ card, and the
 * `choice-resolved` line that told its story is hidden — the card says it better. One answered by
 * the prompt that resumed the agent is no row: that prompt is drawn as the question and its answer. A gate closed by `end` without an answer (#1359: its audience is gone) stays text —
 * a control nobody reads must not look answerable. Earlier firings' "✓ chose" lines stay put:
 * they are the only record of a superseded decision.
 */
function foldChoiceRows(events: RunEvent[]): {
  rows: Map<RunEvent, ChoiceRow>
  hidden: Set<RunEvent>
} {
  const rows = new Map<RunEvent, ChoiceRow>()
  const hidden = new Set<RunEvent>()
  const lastFiring = new Map<string, { e: RunEvent; at: number }>()
  const lastResolved = new Map<string, { e: Extract<RunEvent, { kind: 'choice-resolved' }>; at: number }>()
  events.forEach((e, at) => {
    if (e.kind === 'choice') lastFiring.set(chatGate(e), { e, at })
    else if (e.kind === 'choice-resolved') lastResolved.set(e.id, { e, at })
  })
  // A question answered in its card: every firing of it, not only the last. A run's questions are
  // one gate here, so an earlier question is an earlier firing.
  const answered = new Set(events.flatMap(e => (isTurnBoundary(e) ? [answeredQuestion((e as { event: { prompt: string } }).event.prompt)?.question] : [])))
  for (const e of events) if (e.kind === 'choice' && answered.has(e.title)) hidden.add(e)
  const open = new Set(pendingChoices(events).map(c => c.id))
  for (const [id, firing] of lastFiring) {
    if (hidden.has(firing.e)) continue
    const { kind: _kind, ...choice } = firing.e as { kind: 'choice' } & ChoiceRequest
    const resolved = lastResolved.get(id)
    if (open.has(choice.id)) {
      rows.set(firing.e, { choice })
    } else if (resolved && resolved.at > firing.at) {
      // A resolution from BEFORE this firing answered an earlier gate, not this one — a gate
      // re-fired and then closed by `end` must not wear a pick it never received.
      rows.set(firing.e, { choice, pick: resolved.e.picked })
      hidden.add(resolved.e)
    } else if (events.slice(firing.at + 1).some(isTurnBoundary)) {
      // Not answered in its card: the person wrote a message instead.
      rows.set(firing.e, { choice, passed: true })
    }
  }
  return { rows, hidden }
}

/**
 * The message a question may yet follow: a turn's last message, while the turn has not ended, with
 * nothing after it but what counts or times the turn. The run says the question its block asks only
 * once the agent's process is done, about a second later; till then its block is left out as it is
 * once the question came. A turn that ended without one shows its block as written: nothing came of it.
 */
export function replyBeforeEnd(events: readonly RunEvent[]): RunEvent | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (e.kind === 'choice' || e.kind === 'end' || isTurnBoundary(e)) return undefined
    if (e.kind !== 'driver' || ('subagent' in e.event && e.event.subagent !== undefined)) continue
    if (e.event.type === 'action') return undefined
    // A message with no words (a coding agent may end a turn with one) is not the turn's last word.
    if (e.event.type !== 'text' || e.event.text.trim() === '') continue
    return e
  }
  return undefined
}

/**
 * The ends that are no row: a clean one and one waiting on an answer. The agent's last message is
 * how a clean turn ends, and the question's card is how a waiting one does; a line under them said
 * it twice. One the person stopped is a thin rule where they stopped it, as T3 Code's chat has it:
 * the turn above it did not finish, and nothing else in the chat says so. A failed end is a row
 * where it happened: it says why the agent is not going on, and why the next prompt was needed.
 */
export function quietEnds(events: readonly RunEvent[]): Set<RunEvent> {
  return new Set(events.filter(e => e.kind === 'end' && (e.ok || e.waiting)))
}

/**
 * The replies a question follows: the agent's last message before each question it stopped on.
 * It is what the question is about (a plan to approve), so it is shown whole, not folded.
 */
export function askedReplies(events: readonly RunEvent[]): Set<RunEvent> {
  const asked = new Set<RunEvent>()
  let reply: RunEvent | undefined
  for (const e of events) {
    if (isTurnBoundary(e)) reply = undefined
    else if (e.kind === 'driver' && e.event.type === 'text') reply = e
    else if (e.kind === 'choice' && reply) asked.add(reply)
  }
  return asked
}

// The agent's reply: whole, as Markdown, in the page's own font rather than the log's. The message
// being written is drawn the same way, so the finished message takes its place without a jump.
/** The message being written: its words as they arrive, each block of it coming in out of nothing, as T3 Code writes one. */
function Writing({ text }: { text: string }) {
  return (
    <div className="min-w-0 flex-1 font-sans text-foreground">
      <Markdown text={text} fade />
    </div>
  )
}

/**
 * A message whole. The image files it names that the run's log kept (`images`) are drawn from this
 * computer's copies, each by its address as the message wrote it.
 */
function Reply({ text, images }: { text: string; images?: readonly KeptImage[] | undefined }) {
  const store = useImageStore()
  const shown = useMemo(() => (store && images !== undefined && images.length > 0 ? Object.fromEntries(images.flatMap(image => (image.path !== undefined ? [[image.path, store.option.src(image.name)]] : []))) : undefined), [store, images])
  return (
    <div className="min-w-0 flex-1 font-sans text-foreground">
      <Markdown text={text} {...(shown !== undefined ? { images: shown } : {})} />
    </div>
  )
}

/** The images the run's log kept with an agent's message. */
function replyImages(e: RunEvent): KeptImage[] | undefined {
  return e.kind === 'driver' && e.event.type === 'text' ? e.event.images : undefined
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

/** How long ago a message was said, small and grey, the whole time on hover. */
function Age({ at }: { at: string }) {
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
function ReplyFooter({ text, at }: { text: string; at?: string | undefined }) {
  return (
    <div className="flex h-6 items-center gap-2 font-sans text-muted-foreground opacity-0 transition-opacity group-focus-within/reply:opacity-100 group-hover/reply:opacity-100 pointer-coarse:opacity-100">
      <CopyMessage text={text} />
      {at !== undefined && <Age at={at} />}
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

// A question and the answer the person gave it, in place of the sentence the agent was resumed
// with: a box as wide as the question's card was, the question and the answer under it in grey, as
// Claude Code on the web keeps an answered question. A skipped one says so where the answer would be.
// The questions answered with it (`next`) follow it in the same box, each with its answer.
// `sent`: what OpenAgent sent the agent with it, its own words for the answer first (#2527).
function Answer({ question, answer, next = [], sent }: QuestionAnswered & { next?: QuestionAnswered[] | undefined; sent?: Sent | undefined }) {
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
      <SentWith sent={sent} className="items-start" />
    </div>
  )
}

/** Says when the chat may glide: while the agent works, from the frame after the chat opened at its place. */
function Glide({ working, onGlide }: { working: boolean; onGlide: (glide: boolean) => void }) {
  useEffect(() => {
    if (!working) return onGlide(false)
    const frame = requestAnimationFrame(() => onGlide(true))
    return () => cancelAnimationFrame(frame)
  }, [working, onGlide])
  return null
}

// A message sent while the agent works that it has not read yet, as Claude Code on the web keeps
// one: a bubble as a sent message's, and under it, at its right, in the place and the look of a
// sent message's line of its time and copy, when the agent reads it, a small Send now, and on hover
// the copy and Cancel and edit. Nothing is drawn to the left of the bubble (2026-12-03). A message
// queued for after the turn (⌘Enter) is not in the chat: the bar over the message box keeps it
// (`QueuedBar.tsx`).
function WaitingPrompt({ text, waiting, images }: { text: string; waiting: Waiting; images?: string[] | undefined }) {
  const [open, setOpen] = useState(false)
  const down = useContext(DaemonDown)
  const store = useImageStore()
  const tall = isTall(text)
  return (
    <div className="group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground bubble-in">
      {store && images !== undefined && images.length > 0 && <ImageTiles tiles={images.map((name, at) => ({ key: `${at}:${name}`, src: store.option.src(name) }))} className="mb-2 max-w-[80%] justify-end" />}
      <div role="group" aria-label="Your message, waiting" className="max-w-[80%] min-w-0 rounded-box bg-card p-3 shadow-sm ring-1 ring-hairline">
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
// over it with their picture. `started`: the scheduler that started the session with it.
function Prompt({ text, at, sent, images, fresh = false, from, started }: { text: string; at?: string | undefined; sent?: Sent | undefined; images?: string[] | undefined; fresh?: boolean; from?: By | undefined; started?: By | undefined }) {
  const [open, setOpen] = useState(false)
  const tall = isTall(text)
  // Where the images are shown from: the module that keeps them.
  const store = useImageStore()
  return (
    <div className={`group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground ${fresh ? 'bubble-in' : ''}`}>
      {started !== undefined && <ChatRule words={actWords('Started', started)} className="mb-3 self-stretch" />}
      {from !== undefined && started === undefined && <SentBy by={from} />}
      {store && images !== undefined && images.length > 0 && <ImageTiles tiles={images.map((name, at) => ({ key: `${at}:${name}`, src: store.option.src(name) }))} className="mb-2 max-w-[80%] justify-end" />}
      <div role="group" aria-label={from !== undefined ? `Message from ${whoWords(from)}` : 'Your message'} className="max-w-[80%] min-w-0 rounded-box bg-card p-3 shadow-sm ring-1 ring-hairline">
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
      {sent !== undefined && <SentWith sent={sent} />}
      {/* When it was sent and a copy of it, under the box, shown while the pointer is on the
          message, and always to a finger. */}
      <div className="mt-1 flex h-6 items-center gap-2 pr-1 text-muted-foreground opacity-0 transition-opacity focus-within:opacity-100 group-hover/prompt:opacity-100 pointer-coarse:opacity-100">
        {at !== undefined && <Age at={at} />}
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

/**
 * What OpenAgent sent the agent with a message besides the person's words (#2527): its own words for
 * an answer (`said`); the text it handed over with it (`attached`: where the pushes go, what a
 * scheduled run's check printed, where copied repos are); the sentence it put after it (`added`: how
 * far to take the work); and the skills it gave the agent where it works (`skills`).
 */
export interface Sent {
  said?: string | undefined
  attached?: string | undefined
  added?: string | undefined
  skills?: ListedSkill[] | undefined
}

/** What a prompt's event says OpenAgent sent with it; none when it sent nothing but the words. */
export function sentWith(e: RunEvent, answered: boolean): Sent | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered')) return undefined
  const event = e.event
  const sent: Sent = {
    ...(answered && event.type === 'start' ? { said: event.prompt } : {}),
    ...(event.attached !== undefined ? { attached: event.attached } : {}),
    ...(event.added !== undefined ? { added: event.added } : {}),
    ...(event.type === 'start' && event.skills !== undefined && event.skills.length > 0 ? { skills: event.skills } : {}),
  }
  return Object.keys(sent).length > 0 ? sent : undefined
}

// What OpenAgent sent the agent with a message, after it, folded, since it can be long; opened,
// the text after the person's words as the agent read it, then the skills it was given, each by the
// name and the line its harness lists it by.
function SentWith({ sent, className }: { sent: Sent; className?: string }) {
  const [open, setOpen] = useState(false)
  const text = [sent.said, sent.attached, sent.added].filter(part => part !== undefined).join('\n\n')
  return (
    <div className={cn('mt-1 flex max-w-[80%] min-w-0 flex-col items-end text-xs text-muted-foreground', className)}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex items-center gap-1 hover:text-foreground">
        <span>Sent with this message</span>
        <ChevronRight className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="mt-1 flex max-h-80 w-full flex-col gap-2 overflow-auto rounded-lg border border-border px-3 py-2 text-left">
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
      )}
    </div>
  )
}

/**
 * What the agent waits on in the background in the turn going on: the set its driver said as the
 * agent went idle, until it said none, the agent awake again. Nothing once a new prompt begins.
 * A subagent is in that set too, as a task of its own: its row says it, so it is left out here.
 */
export function backgroundWait(told: readonly RunEvent[]): BackgroundTask[] | undefined {
  for (let at = told.length - 1; at >= 0; at--) {
    const e = told[at]!
    if (isTurnBoundary(e)) return undefined
    if (e.kind === 'driver' && e.event.type === 'background') {
      const subagents = new Set(told.flatMap(one => (one.kind === 'driver' && one.event.type === 'subagent' && one.event.task !== undefined ? [one.event.task] : [])))
      const tasks = e.event.tasks.filter(task => !subagents.has(task.id))
      return tasks.length > 0 ? tasks : undefined
    }
  }
  return undefined
}

/**
 * How many of the commands the agent ran in the background in the turn going on have finished (they ended, or their ■
 * stopped them) while it waits on the others, or on none: the ones the driver listed as the agent waited, and lists no
 * more. None once the agent is awake again: the set is said only while it waits.
 */
export function backgroundFinished(told: readonly RunEvent[]): number {
  const seen = new Set<string>()
  let last: Set<string> | undefined
  for (let at = told.length - 1; at >= 0; at--) {
    const e = told[at]!
    if (isTurnBoundary(e)) break
    if (e.kind !== 'driver' || e.event.type !== 'background') continue
    const ids = e.event.tasks.map(task => task.id)
    if (last === undefined) {
      // The agent woke after it: what it waits on is not known.
      if (ids.length === 0 && told.slice(at + 1).some(after => after.kind === 'driver' && !['notice', 'background', 'queued', 'unqueued'].includes(after.event.type))) return 0
      last = new Set(ids)
    }
    for (const id of ids) seen.add(id)
  }
  const subagents = new Set(told.flatMap(one => (one.kind === 'driver' && one.event.type === 'subagent' && one.event.task !== undefined ? [one.event.task] : [])))
  return [...seen].filter(id => !last?.has(id) && !subagents.has(id)).length
}

/** A tool call or a thought of the coding agent: a step between two of its messages. */
function stepOf(e: RunEvent): ToolStep | undefined {
  if (e.kind !== 'driver') return undefined
  return e.event.type === 'thought' || e.event.type === 'action' ? { ...e.event, ...(e.at !== undefined ? { at: e.at } : {}) } : undefined
}

/**
 * Where the agent was stopped: a rule across the chat with the word in it, and who pressed Stop when
 * that is not the session's person. Who stopped it and when, whoever that was, on hover.
 */
function StoppedRule({ by, hover }: { by?: By | undefined; hover?: string | undefined }) {
  return <ChatRule words={actWords('Stopped', by)} hover={hover} icon={<CircleStop aria-hidden className="size-3.5 opacity-70" />} />
}

/** Who stopped the session and when, as its log says, for the hover of its stop: "Stopped by Suleiman, 3:12 AM". None when the log says neither. */
function stoppedHover(by: By | undefined, at: string | undefined): string | undefined {
  if (by === undefined && at === undefined) return undefined
  return at !== undefined ? `${actWords('Stopped', by)}, ${formatClock(at)}` : actWords('Stopped', by)
}

/** A rule across the chat with a few words in it: where the session was stopped, or went on; `hover`, more of it under the pointer. */
function ChatRule({ words, icon, hover, className = '' }: { words: string; icon?: ReactNode; hover?: string | undefined; className?: string }) {
  const said = (
    <>
      {icon}
      {words}
    </>
  )
  return (
    <div className={`flex min-w-0 flex-1 items-center gap-3 font-sans text-xs text-muted-foreground ${className}`}>
      <span className="h-px flex-1 bg-border" />
      {hover === undefined ? (
        <span className="flex items-center gap-1.5">{said}</span>
      ) : (
        <Tooltip>
          <TooltipTrigger render={<span className="flex items-center gap-1.5" />}>{said}</TooltipTrigger>
          <TooltipContent>{hover}</TooltipContent>
        </Tooltip>
      )}
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** `words` with a capital first letter: OpenAgent's scheduler named first on its line. */
const capitalized = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)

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

/** What a tool call gave back: no row and no step of its own, a part of its call. */
function outputOf(e: RunEvent): (CallOutput & { id: string }) | undefined {
  return e.kind === 'driver' && e.event.type === 'output' ? e.event : undefined
}

/**
 * Fold each run of the agent's steps (tool calls and thoughts with no other row between them)
 * into its first row, which stands for the whole run. A run with no call in it, thoughts alone,
 * is no row at all: the chat has no thinking row. What a call gave back (its `output` event, by
 * the call's id) is put on its call, wherever the call is. While the agent works (`live`), a call that is
 * the last event is the call going on now (`current`): it is not in its run yet, the chat's last
 * line says it. For a person who asked to see what the agent thought (`thoughts`), a thought is
 * a step of its run, where it was thought, as T3 Code has them, and a run of thoughts alone is a row.
 */
function foldSteps(
  events: readonly RunEvent[],
  live = false,
  thoughts = false,
): { rows: RunEvent[]; steps: Map<RunEvent, ToolStep[]>; current?: Extract<ToolStep, { type: 'action' }> } {
  const last = events[events.length - 1]
  const going = live && last !== undefined ? stepOf(last) : undefined
  if (going?.type === 'action') return { ...foldSteps(events.slice(0, -1), false, thoughts), current: going }
  const rows: RunEvent[] = []
  const steps = new Map<RunEvent, ToolStep[]>()
  let run: { head: RunEvent; steps: ToolStep[] } | undefined
  const calls = new Map<string, Extract<ToolStep, { type: 'action' }>>()
  // The call the agent was in, until it says or thinks something after it: a stop then is of that call.
  let inCall: Extract<ToolStep, { type: 'action' }> | undefined
  const close = (): void => {
    if (run?.steps.some(step => thoughts || step.type === 'action')) {
      rows.push(run.head)
      steps.set(run.head, run.steps)
    }
    run = undefined
  }
  for (const e of events) {
    const output = outputOf(e)
    if (output) {
      const call = calls.get(output.id)
      if (call) call.output = { text: output.text, ...(output.held ? { held: true } : {}), ...(output.failed ? { failed: true } : {}), ...(output.exitCode !== undefined ? { exitCode: output.exitCode } : {}), ...(output.changed ? { changed: output.changed } : {}), ...(output.images ? { images: output.images } : {}) }
      continue
    }
    // A call the person's stop cut short did not fail: it was stopped, and says so.
    if (e.kind === 'end' && e.stopped && inCall?.output?.failed) {
      const { text, held, changed, images } = inCall.output
      inCall.output = { text, ...(held ? { held } : {}), ...(changed ? { changed } : {}), ...(images ? { images } : {}), stopped: true }
    }
    const step = stepOf(e)
    if (step?.type === 'action' && step.id !== undefined) calls.set(step.id, step)
    if (step?.type === 'action') inCall = step
    else if (step !== undefined || isTurnBoundary(e) || e.kind === 'end' || (e.kind === 'driver' && e.event.type === 'text')) inCall = undefined
    if (step === undefined) {
      close()
      rows.push(e)
    } else if (run) run.steps.push(step)
    else run = { head: e, steps: [step] }
  }
  close()
  return { rows, steps }
}

/**
 * A row the chat says in its own words (row-words.ts): what happened in grey, and the thing it
 * happened to beside it, in the page's own colour — a branch, a pull request's number, when a
 * quota comes back. The first half wraps, since a log line is a sentence; the second is one line,
 * since it is a name. A failure paints the whole row, so the thing beside it is not lit against
 * the red.
 */
function RowLine({ words, tone, hover }: { words: RowWords; tone: string; hover?: string | undefined }) {
  const { said, thing, href, detail } = words
  const lit = tone === '' ? 'text-foreground' : tone
  const saidClass = `min-w-0 whitespace-pre-wrap break-words ${tone || 'text-muted-foreground'}`
  return (
    <div className="min-w-0 flex-1 font-sans text-sm">
      <div className="flex min-w-0 items-baseline gap-1.5">
        {hover === undefined ? (
          <span className={saidClass}>{said}</span>
        ) : (
          <Tooltip>
            <TooltipTrigger render={<span className={saidClass} />}>{said}</TooltipTrigger>
            <TooltipContent>{hover}</TooltipContent>
          </Tooltip>
        )}
        {thing !== undefined &&
          (href !== undefined ? (
            <a href={href} target="_blank" rel="noreferrer" className={`min-w-0 shrink-0 truncate hover:underline ${lit}`}>
              {thing}
            </a>
          ) : (
            <span className={`min-w-0 truncate ${lit}`}>{thing}</span>
          ))}
      </div>
      {detail !== undefined && <div className={`mt-0.5 whitespace-pre-wrap break-words opacity-80 ${tone || 'text-muted-foreground'}`}>{detail}</div>}
    </div>
  )
}

/**
 * A screen's row: the one line the package wrote, whole, in the chat's own words rather than the
 * log's — it is a thing to press, not a line of output, and the chat knows nothing of what the
 * screen is beyond that line. Live, it opens the pane that shows the screen. Once the screen has
 * gone the same line stays, unpressable and quiet, saying where the agent had been looking. It is
 * one line whatever it says: an address can be three hundred characters, and the row is read at a
 * glance.
 */
function ScreenRow({ label, onOpen }: { label: string; onOpen?: (() => void) | undefined }) {
  if (!onOpen) return <div className="min-w-0 flex-1 truncate font-sans text-sm text-muted-foreground">{label}</div>
  return (
    <button type="button" onClick={onOpen} className="group/screen flex min-w-0 flex-1 items-center gap-1.5 text-left font-sans text-sm text-foreground">
      <span className="min-w-0 truncate group-hover/screen:underline">{label}</span>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}

// A row's time: small, at the row's right edge, shown while the pointer is on the row. Its place
// is always there, so nothing moves when it shows.
const TIME = 'ml-auto shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100'

/** How near its end a chat counts as being at it, in pixels: the scroller's own measure. */
const AT_END = 8
const NONE_QUEUED: readonly WaitingMessage[] = []

/**
 * Whether an event is a row at all. The agent's session id is plumbing, not conversation: the
 * session's menu reads it from the events. A turn's end and what the run has spent are not rows
 * either: the run's details count the turns and total the spend. A quota reading is worth a row
 * only when the quota is running low or used up; the agent reports it after every turn,
 * "allowed" included. The name the session was given is not a row: it is the name, written where
 * a name goes — the top bar and the rail — and a line announcing it read as a step the agent took.
 * A message queued for after the turn is in the bar over the box until it is sent (`QueuedBar.tsx`).
 */
function shownAsRow(e: RunEvent): boolean {
  if (e.kind === 'session-update' || e.kind === 'usage' || e.kind === 'title' || isStopAct(e)) return false
  if (e.kind === 'driver' && (e.event.type === 'result' || e.event.type === 'tokens' || e.event.type === 'thinking' || e.event.type === 'background' || e.event.type === 'queued' || e.event.type === 'unqueued')) return false
  if (e.kind === 'driver' && e.event.type === 'rate-limit') return e.event.limit.status !== 'allowed'
  return true
}

/**
 * The quota readings worth a row: the ones that say a change, a window running low or used up where the reading before
 * said otherwise. The agent reports one after almost every step, and said as a row each time, "The seven-day quota is
 * running low" stood between the steps of a turn 53 times in one session. The figure as it stands is the Activity
 * panel's ({@link quotaNow}).
 */
export function quotaChanges(events: readonly RunEvent[]): Set<RunEvent> {
  const shown = new Set<RunEvent>()
  let last: string | undefined
  for (const e of events) {
    if (e.kind !== 'driver' || e.event.type !== 'rate-limit') continue
    const state = `${e.event.limit.status} ${e.event.limit.window}`
    if (state !== last && e.event.limit.status !== 'allowed') shown.add(e)
    last = state
  }
  return shown
}

/** The quota as the newest reading says it, for the Activity panel: the window it reports on, how full, when it resets; none before a reading. */
export function quotaNow(events: readonly RunEvent[]): { window: string; status: string; percentUsed?: number; resetsAt: number } | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (e.kind !== 'driver' || e.event.type !== 'rate-limit') continue
    const { limit } = e.event
    const own = limit.windows?.find(window => window.window === limit.window)
    return { window: limit.window, status: limit.status, ...(own?.percentUsed !== undefined ? { percentUsed: own.percentUsed } : {}), resetsAt: limit.resetsAt }
  }
  return undefined
}

// The room the log's scroller keeps for a scroll bar on its right, written on it as `--log-gutter`:
// none where the scroll bar lies over the content (a phone's, a Mac's), its width where it takes
// room of its own, shown or not. Read again as the scroller changes its size.
function useGutterRead(viewport: RefObject<HTMLDivElement | null>, on: boolean): void {
  useLayoutEffect(() => {
    const view = viewport.current
    if (!on || !view) return
    const read = () => view.style.setProperty('--log-gutter', `${view.offsetWidth - view.clientWidth}px`)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(view)
    return () => observer.disconnect()
  }, [viewport, on])
}

// The room the log's rows have got smaller: the message box's bar grew over the log's end (a
// question opened over it, the agent's work came in), or the view itself got shorter (the top
// bar's details opened, a notice came under it). A log that was at its end stays at it. The
// scroller does this itself only for a log that follows its end, and a frame late. A log left at
// its end, an ended agent's, it leaves where it was, its last rows under the bar. Done as the room
// at the list's end or the view changes its size, before the frame is drawn.
function useEndKept(viewport: RefObject<HTMLDivElement | null>, endRoom: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const view = viewport.current
    const room = endRoom.current
    if (!view || !room || typeof ResizeObserver === 'undefined') return
    // What the rows have of the view: its height, less the room the bar takes at the end.
    const left = () => view.clientHeight - room.getBoundingClientRect().height
    let was = left()
    const observer = new ResizeObserver(() => {
      const lost = was - left()
      was -= lost
      // A bar that got shorter, a view that got taller: nothing to keep.
      if (lost <= 0) return
      if (view.scrollHeight - view.scrollTop - view.clientHeight - lost <= AT_END) view.scrollTop = view.scrollHeight
    })
    observer.observe(room)
    observer.observe(view)
    return () => observer.disconnect()
  }, [viewport, endRoom])
}

// A message sent lands at the log's end: the log goes there, also from a reader who had scrolled
// up, and follows its end from then on. `sent` counts the messages sent and not yet read back as
// their own prompt lines; it going up is a message just sent.
/** The keys that scroll a focused scroll box: a key among them is the person scrolling. */
const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp', ' '])

/** How close to the end counts as at it, in pixels: the scroller's own edge. */
const AT_END_PX = 8

/**
 * The chat follows what the agent writes for as long as the person has not scrolled away from its
 * end, and only the person stops it: a wheel, a touch, a scrolling key, or a drag of the scroll
 * bar that leaves the end. Content that grows never does. The scroller's own following rested on
 * the page's state of the run and on which way the last scroll went, and an answer streaming in
 * pieces faster than it caught up stopped it: the page stood still, the rest of the answer below
 * the fold, and its arrow hidden, as the scroller still took itself to be following. Here every
 * growth of the chat while it follows brings its end back into view (gliding, while the agent works).
 * Scrolled away, the scroller saw the same press, and its "Jump to latest" shows.
 */
function KeepFollowing({ viewport, stick, settling = false, keyed }: { viewport: RefObject<HTMLDivElement | null>; stick: boolean; /** The chat opened at its end and its texts are not drawn yet: it stays at its end until they are. */ settling?: boolean; /** Set to what a scrolling key pressed in the chat tells it (the scroll box's own `onKeyDown`). */ keyed: MutableRefObject<(() => void) | null> }) {
  // A chat that opens following its end follows it, and so does one whose agent goes again; one
  // opened elsewhere (an ended run's last reply) waits for the person to reach the end. The page's
  // state of the run going quiet for a moment, mid-answer, stops nothing: only the person does.
  const following = useRef(stick || settling)
  useEffect(() => {
    if (stick) following.current = true
  }, [stick])
  // An ended run's chat opens at its end, and on a slow page before the plugins that draw its
  // messages are in: the rows come up with no words, then grow by them, and the chat, which follows
  // nothing, was left short of its end by what they grew. Until they are drawn it stays at its end,
  // unless the person scrolled away; then it follows nothing again.
  const settled = useRef(!settling)
  useLayoutEffect(() => {
    if (settling || settled.current) return
    settled.current = true
    const view = viewport.current
    if (view && following.current) view.scrollTop = view.scrollHeight
    if (!stick) following.current = false
  }, [settling, stick, viewport])
  useEffect(() => {
    const view = viewport.current
    if (!view || typeof ResizeObserver === 'undefined') return
    const gap = () => view.scrollHeight - view.scrollTop - view.clientHeight
    // The person's own scrolling: a wheel, a touch or a key for a moment, the scroll bar while it is held.
    let byHandUntil = 0
    let dragging = false
    const byHand = () => void (byHandUntil = Date.now() + 1000)
    keyed.current = byHand
    // A press on the scroll box itself, not on a row in it, is a press on its bar.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === view) dragging = true
    }
    const onPointerUp = () => void (dragging = false)
    const onScroll = () => {
      if (dragging || Date.now() <= byHandUntil) following.current = gap() <= AT_END_PX
    }
    const follow = () => {
      if (following.current && gap() > 1) view.scrollTop = view.scrollHeight
    }
    const grows = new ResizeObserver(follow)
    grows.observe(view)
    for (const child of view.children) grows.observe(child)
    // A row added or taken out changes the content's height, which the observer above sees; a new
    // content element (none here) would not be observed, so the list of children is watched too.
    const rows = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(follow)
    rows?.observe(view, { childList: true, subtree: true, characterData: true })
    view.addEventListener('wheel', byHand, { passive: true })
    view.addEventListener('touchmove', byHand, { passive: true })
    view.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerup', onPointerUp)
    view.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      grows.disconnect()
      rows?.disconnect()
      view.removeEventListener('wheel', byHand)
      view.removeEventListener('touchmove', byHand)
      keyed.current = null
      view.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      view.removeEventListener('scroll', onScroll)
    }
  }, [viewport, keyed])
  return null
}

/**
 * Rows that land above the ones shown (the lines before them, read on a scroll up) leave the
 * reader's place as it is: the first row in sight is where it was. Read off that row before the
 * rows land and after, whatever else moved the chat meanwhile: a browser that anchors its scroll
 * has already kept the place, another has not, and the scroller's own keeping glided there while
 * the agent worked (the chat scrolls smoothly then), the next batch read on the way.
 */
function usePlaceKept(viewport: RefObject<HTMLDivElement | null>, from: number): void {
  const kept = useRef<{ from: number; row?: Element; top?: number }>({ from })
  // Drawn again for lines that start earlier: the page is still as it was before them.
  if (kept.current.from !== from) {
    const view = viewport.current
    const edge = view?.getBoundingClientRect().top ?? 0
    const rows = [...(view?.querySelectorAll('[data-message-id]') ?? [])]
    const row = rows.find(each => each.getBoundingClientRect().bottom > edge) ?? rows[0]
    if (row) kept.current = { from: kept.current.from, row, top: row.getBoundingClientRect().top }
  }
  useLayoutEffect(() => {
    const { row, top } = kept.current
    kept.current = { from }
    const view = viewport.current
    if (!view || !row || top === undefined || !row.isConnected) return
    const moved = row.getBoundingClientRect().top - top
    if (Math.abs(moved) < 1) return
    const behavior = view.style.scrollBehavior
    view.style.scrollBehavior = 'auto'
    view.scrollTop += moved
    view.style.scrollBehavior = behavior
  }, [viewport, from])
}

/**
 * How near the first line shown the reader is, in screens of the chat, when the lines before it are read: a few
 * screens ahead, so a batch (2,000 to 3,500px, read in under half a second) has landed above the reader before a
 * scroll up gets there. At 600px a wheel turned on reached the top, stopped dead, and waited for it, at every batch.
 */
const SCREENS_AHEAD = 3
/** The same, in pixels, at the least: a chat in a short pane still reads ahead. */
const NEAR_TOP_MIN_PX = 2000

/**
 * Reads the lines before the first one shown as the reader nears it, a few screens ahead, as they scroll up; and
 * while the chat does not fill its view, which no scroll up can reach the top of, once it stands where it opens and
 * each time a batch has landed. Only the reader's own way up reads ahead: a long run's turns are folded to a line
 * each, so a chat that opened within a few screens of its top read batch after batch, its whole log (1.3 MB, twelve
 * reads in a row) before anyone scrolled. Once they scroll up, each batch that lands with them still near the top
 * reads the next, as a wheel turned at the very top moves nothing and says nothing; rows put above them move their
 * place down, never up, and once that is out of reach they scroll up again first. With the log's first line shown
 * there is nothing before it, and nothing is read. The reader's place is kept as the rows land above it
 * ({@link usePlaceKept}).
 */
function OlderLines({ viewport, from, loading, onOlder }: { viewport: RefObject<HTMLDivElement | null>; from: number; loading: boolean; onOlder: () => void }) {
  const ask = useRef(onOlder)
  ask.current = onOlder
  // The reader scrolled up, and has not left the reach of the top since.
  const goingUp = useRef(false)
  useEffect(() => {
    const view = viewport.current
    if (!view || loading) return
    const near = () => view.scrollTop <= Math.max(NEAR_TOP_MIN_PX, view.clientHeight * SCREENS_AHEAD)
    // Where the reader stood at the last scroll: one that goes up from there is theirs.
    let was = view.scrollTop
    const onScroll = () => {
      const up = view.scrollTop < was
      was = view.scrollTop
      if (!near()) goingUp.current = false
      else if (up) {
        goingUp.current = true
        ask.current()
      }
    }
    view.addEventListener('scroll', onScroll, { passive: true })
    // Two frames on: the scroller has put the chat at its place, or the rows that landed under the reader's.
    let frame = requestAnimationFrame(
      () =>
        (frame = requestAnimationFrame(() => {
          was = view.scrollTop
          if (view.scrollHeight <= view.clientHeight || (goingUp.current && near())) ask.current()
        })),
    )
    return () => {
      view.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [viewport, from, loading])
  return null
}

function FollowSent({ sent }: { sent: number }) {
  const { scrollToEnd } = useMessageScroller()
  const was = useRef(sent)
  useLayoutEffect(() => {
    if (sent > was.current) scrollToEnd({ behavior: 'smooth' })
    was.current = sent
  }, [sent, scrollToEnd])
  return null
}

// Opens the chat at the top of a reply when the reply and what follows it are taller than the view.
function OpenAtReply({ messageId, viewport }: { messageId: string; viewport: RefObject<HTMLDivElement | null> }) {
  const { scrollToMessage } = useMessageScroller()
  useLayoutEffect(() => {
    const view = viewport.current
    const row = [...(view?.querySelectorAll<HTMLElement>('[data-message-id]') ?? [])].find(el => el.dataset['messageId'] === messageId)
    if (!view || !row) return
    const top = row.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop
    if (view.scrollHeight - top > view.clientHeight) scrollToMessage(messageId, { align: 'start' })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/**
 * A finished turn's line, under its prompt, as T3 Code's: how long the agent worked. A click opens
 * the turn: the steps it took and what it wrote on the way. Under the pointer, it says when the turn ended.
 */
// Folded, the line holds the images its steps read or made, small at its end, as the steps' own rows do.
function FoldLine({ ms, continued, open, endedAt, images, onToggle }: { ms: number | undefined; /** The part began at a message sent while the agent worked. */ continued: boolean; open: boolean; endedAt: string | undefined; images: readonly KeptImage[]; onToggle: () => void }) {
  return (
    <div className="group/fold flex min-w-0 flex-1 items-center border-b border-foreground/5 pb-2 font-sans text-sm text-muted-foreground">
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex items-center gap-1 rounded-sm hover:text-foreground">
        {ms !== undefined ? `${continued ? 'Continued' : 'Worked'} for ${formatElapsed(ms)}` : continued ? 'Continued' : 'Worked'}
        <ChevronRight aria-hidden className={cn('size-3.5 opacity-70 transition-transform', open && 'rotate-90')} />
      </button>
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        {endedAt !== undefined && (
          <Tooltip>
            <TooltipTrigger render={<span className="hidden text-xs tabular-nums group-focus-within/fold:inline group-hover/fold:inline" />}>{formatClock(endedAt)}</TooltipTrigger>
            <TooltipContent>{new Date(endedAt).toLocaleString()}</TooltipContent>
          </Tooltip>
        )}
        {!open && <CallImages images={images} />}
      </span>
    </div>
  )
}

/**
 * The Stop pressed on the turn going on: the log says it the moment it is pressed, before the
 * agent has heard it, for everyone who has the session open. Who pressed it, when the log says.
 */
function stopPressed(events: readonly RunEvent[]): { by?: By } | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (isTurnBoundary(e) || e.kind === 'end') return undefined
    if (e.kind === 'act' && isStopAct(e)) return e.by !== undefined ? { by: e.by } : {}
  }
  return undefined
}

/** The line under the prompt of the turn going on, as T3 Code has one: "Working for 31s", counting. Once the turn ends its place is the fold's line. */
function WorkingLine({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  return <div className="flex min-w-0 flex-1 items-center border-b border-foreground/5 pb-2 font-sans text-sm text-muted-foreground tabular-nums">Working for {formatElapsed(now - Date.parse(since))}</div>
}

/** The chat's last row from the moment Stop is pressed until the turn has ended, in place of what the agent does or waits on; who pressed it when that is not the session's person. */
function StoppingLine({ by }: { by?: By | undefined }) {
  return (
    <div role="status" className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 py-0.5 font-sans text-sm text-muted-foreground">
      <CircleStop aria-hidden className="mr-1 ml-0.5 size-4 shrink-0 opacity-70" />
      <span className="live-shine min-w-0 truncate">{actWords('Stop pressed', by)}, stopping…</span>
    </div>
  )
}

export function EventList({
  events,
  writing = '',
  sending,
  sendingImages,
  sendingAt,
  working = false,
  queued = NONE_QUEUED,
  stick = true,
  openAt,
  head,
  tail,
  startedAt,
  evenEdges = false,
  projectId,
  agentId,
  person,
  onSaid,
  focusNext,
  setup,
  onOpenSubagent,
  onOpenScreen,
  before,
  onOlder,
  onReadBack,
  loadingOlder = false,
}: {
  events: RunEvent[]
  /** `events` are the end of a longer log (`src/log-window.ts`): where they start in it, how many
   *  prompts are before them, and what is read of the lines before them (the prompt and the edits
   *  of the turn they start in). The rows keep their ids as the lines before them are read. */
  before?: Pick<LogWindow, 'from' | 'turns' | 'earlier' | 'sent'> | undefined
  /** Read the lines before `events`: called as the reader nears the first row. */
  onOlder?: (() => void) | undefined
  /** Read the lines back to the one at `place` in the whole log: a jump to a message whose row is not read yet. */
  onReadBack?: ((place: number) => void) | undefined
  /** Those lines are being read: a small moving mark stands over the first row. */
  loadingOlder?: boolean
  /** The message the agent is writing, as far as it has got: the agent's row after the last, drawn
   *  as a finished reply is. Never an event: its whole message's row replaces it. */
  writing?: string
  /** A message just sent: its turn's prompt row, the first in a run with no prompt yet, until the
   *  prompt's own line arrives and takes the same row. Being a prompt, the scroller brings it into view. */
  sending?: string | undefined
  /** The images that message goes with, by the names the dashboard kept them under. */
  sendingImages?: string[] | undefined
  /** When that message was sent, where this page did not see it go (a reload): the line under it, "Working for…", counts from then. */
  sendingAt?: string | undefined
  /** The agent is working: a moving row closes the feed, the call going on now, else "Thinking",
   *  so a quiet agent never looks stalled. */
  working?: boolean
  /** Messages sent while the agent works that it has not read yet: each a last row of the feed,
   *  with Send now or "Queued" under it, until the agent reads it and it shows where it landed. */
  queued?: readonly WaitingMessage[]
  stick?: boolean
  /** Where a non-following log opens; a replay opens at the outcome (#948), not page one. */
  openAt?: 'start' | 'end'
  /** Before the first row, inside the scroller. */
  head?: ReactNode
  /** Pinned after the last row, inside the scroller (#1265): the log's "and then…" — a web agent's
   *  live mirror box — that must scroll (and stick) with the log rather than float over it. */
  tail?: ReactNode
  /** When a log whose first prompt is in its head, not among its rows (a subagent's), began: its
   *  turn's time is counted from there. */
  startedAt?: string | undefined
  /** The log fills a pane: its column is as wide as the pane, and its words and painted blocks stand
   *  as far from the pane's right edge as from its left, the room its scroller keeps for a scroll bar
   *  taken off its right padding. The page's chat is a column of a reading width, centred in the room
   *  left of that bar, and the message box under it stops short of the bar too (ChatPane). */
  evenEdges?: boolean
  /** The log's own project: with it, a resolved gate is the collapsed ✓ card, and an open one is
   *  the question's card when the log knows its agent too. Without it, every `choice` row keeps the
   *  formatter's text. */
  projectId?: string | undefined
  /** The log's own agent, which an open question's card answers. */
  agentId?: string | undefined
  /** Whom the session is for, by GitHub username, on a machine shared by a team: a message someone else sent says who. */
  person?: string | undefined
  /** Told what an answer said to the agent, so the chat can show it at once. */
  onSaid?: ((text: string) => void) | undefined
  /** Given the focus once a question is answered from its card: the message box. */
  focusNext?: (() => void) | undefined
  /** What is set up for the agent before it begins: while that goes on, the chat's last row names its step. */
  setup?: SessionSetup | undefined
  /** Open a subagent beside the chat, by its row's key: what a subagent's row does on a click. */
  onOpenSubagent?: ((key: string) => void) | undefined
  /** Show the run's live screen: what the row of a live screen does on a click. Without it, the
   *  row is a line of text. */
  onOpenScreen?: (() => void) | undefined
}) {
  // The fenced blocks a module shows elsewhere: ask's question block, which its card asks.
  const texts = useMountedModules()
  const elsewhere = blocksShownElsewhere(texts)
  const choiceRows = useMemo(() => (projectId ? foldChoiceRows(events) : undefined), [projectId, events])
  const screenRows = useMemo(() => foldScreenRows(events), [events])
  const passed = useMemo(() => quietEnds(events), [events])
  // Who stopped the session where it was stopped and when, and the scheduler that started it.
  const acted = useMemo(() => whoActed(events, (before?.from ?? 0) === 0), [events, before?.from])
  // A message or a Stop by someone else than the session's person says who; theirs, nothing.
  const other = (by: By | undefined): By | undefined => (by !== undefined && !isPerson(by, person) ? by : undefined)
  // The lines start after the log's first: they open no run, and their first turn may have begun before them.
  const from = before?.from ?? 0
  const cut = from > 0
  // Of the turn they start in: its prompt.
  const earlier = before?.earlier
  const cutTurn = useMemo(() => (cut ? (earlier ?? []).filter(isTurnBoundary) : []), [cut, earlier])
  // Whether the last turn ended, by the log: until it has, it is shown whole.
  const lastEnded = useMemo(() => lastTurnEnded(events), [events])
  // A prompt is known by its turn, so the message being sent is the row its own line becomes; any
  // other row by its line's place in the whole log, so it stays the same row when the lines before it are read.
  const turnsBefore = before?.turns ?? 0
  const { rowIds, turns } = useMemo(() => {
    let turns = turnsBefore
    return { rowIds: new Map(events.map((e, at) => [e, isTurnBoundary(e) ? `turn:${++turns}` : String(from + at)])), turns }
  }, [events, from, turnsBefore])
  const asked = useMemo(() => askedReplies(events), [events])
  // While the agent works, what it writes next glides the page up rather than moving it in one jump
  // (the scroller follows with the viewport's own scroll behavior): from its second frame on, so
  // the chat opens at its place at once and never glides through its whole history.
  const [glide, setGlide] = useState(false)
  // The coding agent's own subagents, and what of the log their rows say instead.
  const calls = useMemo(() => callSubagents(events), [events])
  const theirs = useMemo(() => subagentEvents(events), [events])
  // An answer just given to the question the chat asks: it stands where the card was until the
  // agent's own line of it arrives in that same place, as Claude Code on the web answers in place.
  // It is no message at the end, which came and then went back up.
  const sentAnswer = sending !== undefined ? answeredQuestion(sending) : undefined
  const answeredInPlace = sentAnswer && choiceRows ? [...choiceRows.rows].find(([, row]) => row.pick === undefined && row.choice.title === sentAnswer.question)?.[0] : undefined
  // The message just sent, as the prompt line its run is about to write: dated when it was sent, so
  // the line under it comes and counts from then, the moment a message is sent, not seconds later
  // when the run writes its first line.
  const sentAt = useMemo(() => (sending !== undefined ? (sendingAt ?? new Date().toISOString()) : undefined), [sending, sendingAt])
  // Its row holds no time, as one being sent shows none.
  const sent: RunEvent | undefined = sending !== undefined ? { kind: 'driver', event: { type: 'start', prompt: sending, ...(sendingImages !== undefined && sendingImages.length > 0 ? { images: sendingImages } : {}) } } : undefined
  // Every row and every passed end, in their turns; `shown` is the rows alone.
  // A usage limit OpenAgent went on from on another account by itself: one calm line, not the limit's rows.
  const switches = useMemo(() => limitSwitches(events), [events])
  const quotaRows = useMemo(() => quotaChanges(events.filter(e => !switches.hidden.has(e))), [events, switches])
  const kept = inTurns(events, answeredInPlace ? undefined : sent, cut).filter(e => shownAsRow(e) && !(e.kind === 'driver' && e.event.type === 'rate-limit' && !quotaRows.has(e)) && !switches.hidden.has(e) && !choiceRows?.hidden.has(e) && !screenRows.hidden.has(e) && !theirs.has(e))
  // Every event and the message just sent: what the turn going on is read off.
  const told = sent === undefined ? events : [...events, sent]
  // The text of a row's message: the reply a question follows, or may yet, without the question's block.
  const unended = useMemo(() => replyBeforeEnd(events), [events])
  const textOf = (e: RunEvent): string | null => {
    const text = messageText(e)
    return text !== null && (asked.has(e) || e === unended) ? withoutBlocks(text, elsewhere) : text
  }
  // A reply that was only its question's block is no row: the card under it is the question.
  // A run of the agent's steps is one row, its first.
  const written = withoutBlocks(writing, elsewhere)
  const unfolded = kept.filter(e => !passed.has(e) && textOf(e) !== '')
  const preferences = usePreferences()
  const { rows: shown, steps, current } = foldSteps(unfolded, working && !written, preferences.showThinking !== false)
  // Nothing has come since the prompt, not even a thought that is no row: the agent is starting.
  const starting = unfolded.length > 0 && isTurnBoundary(unfolded[unfolded.length - 1]!)
  // When the turn going on began: the line under its prompt counts from there.
  // The agent's turn can end while subagents of its own still work in the background: it waits,
  // with no moving row, until a subagent's message wakes it and the line counts again from then.
  let turnOverAt = -1
  let wokeAt: string | undefined
  told.forEach((e, at) => {
    if (e.kind !== 'driver') return
    if (e.event.type === 'result') {
      turnOverAt = at
      wokeAt = undefined
    } else if (isTurnBoundary(e)) {
      // A new prompt starts a turn of its own, counted from that prompt.
      turnOverAt = -1
      wokeAt = undefined
    } else if (turnOverAt >= 0 && wokeAt === undefined && isAgentsOwn(e)) wokeAt = e.at
  })
  // Or the turn stays open with the main agent blocked on its subagents' calls, idle all the same:
  // read off its own steps (`subagentWait`), with the same blank line and the same count from its wake.
  const blocked = subagentWait(events)
  const waitsOnItsOwn = (turnOverAt >= 0 && wokeAt === undefined && turnOverAt > told.findIndex(isTurnBoundary) && !told.slice(turnOverAt + 1).some(isTurnBoundary)) || blocked.waiting
  // A turn the person began by sending a message counts from the send, not from its prompt line,
  // which its run writes seconds later: the count would go back to nothing when that line came.
  const lastSent = useRef<string | undefined>(undefined)
  if (sentAt !== undefined) lastSent.current = sentAt
  const turnBoundary = [...unfolded].reverse().find(isTurnBoundary)
  const sentTurn = lastSent.current !== undefined && turnBoundary !== undefined && turnBoundary !== sent && told.find(e => isTurnBoundary(e) && e !== sent && e.at !== undefined && e.at > lastSent.current!) === turnBoundary
  const turnStart = later(wokeAt, blocked.wokeAt) ?? (sentTurn || (sent !== undefined && turnBoundary === sent) ? lastSent.current : turnBoundary?.at) ?? cutTurn.find(isTurnBoundary)?.at ?? startedAt ?? unfolded[unfolded.length - 1]?.at
  // A row is known by its event's place in the whole log, not among the rows shown: a row that
  // stops being shown (an end the run went on after) then changes no other row's identity, and
  // the scroller keeps its place. A message just sent is the next turn's.
  const idOf = (e: RunEvent): string => rowIds.get(e) ?? `turn:${turns + 1}`
  const rows = subagentRows(events, working)
  // A prompt or the agent's own words part them: what it started after saying something comes after those words.
  const reports = new Map(calls.flatMap(call => {
    const report = subagentReport(events, call.id)
    return report !== undefined ? [[`call:${call.id}`, report] as const] : []
  }))
  const background = working ? backgroundWait(told) : undefined
  // Once the coding agent said its session began, it is set up: what goes on is its own thinking.
  const begun = cut || events.some(e => e.kind === 'session-update')
  // The call going on now is no row yet: the chat's last row says it, as T3 Code's does.
  const listed = shown
  const started = subagentSteps(shown, rows, e => isTurnBoundary(e) || (e.kind === 'driver' && e.event.type === 'text'))
  const startedRows = (at: number): ReactNode => {
    // What a subagent sent is on its own row: no row for the message.
    const steps = started.get(at)
    if (!steps) return null
    const first = steps[0]!
    return (
      <MessageScrollerItem key={`subagent-agent-${first.key}`} messageId={`subagent-agent-${first.key}`} className="group/row -mx-1.5 flex items-start gap-2 rounded-sm px-1.5">
        <SubagentSteps rows={steps} reports={reports} onOpen={onOpenSubagent} />
      </MessageScrollerItem>
    )
  }
  // The session is being set up: the agent works and its first prompt is all there is. The chat's
  // last row then names the step going on now, as T3 Code's "Starting Claude"; once the agent began, the chat has no line for it.
  const settingUp = setup !== undefined && !cut && working && !written && starting && !begun && unfolded.filter(isTurnBoundary).length === 1
  // The page's message box lies over the log's end (ChatPane says how much of it, `--chat-bottom`;
  // with no bar there is none): the rows end above it.
  //
  // That room is an element and no padding: the scroller acts on its content growing (it stays at
  // the end), and padding is no part of that. It is the list's first element and is drawn last.
  //
  // No row is the scroller's anchor: a message sent lands under the last answer, where it is
  // written, as Claude Code on the web shows it, and the log follows its end. An anchor brought
  // each new prompt to the top of the view, a jump of the whole page, and the room the scroller
  // kept under it was measured a frame late, so the chat shook as the answer grew.
  //
  // The viewport's scroll padding is for the browser: a page down moves by what is seen, and a row
  // brought into view lands clear of the bar.
  const viewport = useRef<HTMLDivElement>(null)
  // What a scrolling key pressed in the chat tells the part that keeps it following (`KeepFollowing`).
  const scrollKeyed = useRef<(() => void) | null>(null)
  const endRoom = useRef<HTMLDivElement>(null)
  useEndKept(viewport, endRoom)
  usePlaceKept(viewport, from)
  useGutterRead(viewport, evenEdges)
  // The last row of each turn the agent finished, with what its footer copies: everything the
  // agent said since the person's last message, its messages one paragraph apart, as Claude Code on
  // the web's copy takes them; a turn that said nothing but a question, the question. Claude Code
  // puts the pair under the question the turn ended on too, open or answered, shown while the
  // pointer is on the turn. An answer to the agent's question goes on the same turn, as it does there. The turn going on has none until it ends: the agent has not
  // finished saying it.
  const footers = new Map<RunEvent, string>()
  let last: { row: RunEvent; text: string } | undefined
  let said: string[] = []
  for (const e of shown) {
    const message = textOf(e)
    const choiceRow = choiceRows?.rows.get(e)
    if (isTurnBoundary(e)) {
      if (message !== null && answeredQuestion(message)) continue
      if (last) footers.set(last.row, last.text)
      last = undefined
      said = []
    } else if (message !== null) {
      said.push(message)
      last = { row: e, text: said.join('\n\n') }
    } else if (choiceRow) last = { row: e, text: said.length > 0 ? said.join('\n\n') : choiceRow.choice.title }
  }
  // The last turn's copy and time wait for its words: a message still coming in word by word has not ended on the page.
  if (last && !working && sending === undefined) footers.set(last.row, last.text)
  // The jump list at the chat's left (#2503): each message the person sent, with the agent's last words of its turn;
  // first the ones before the lines the chat holds, known by the ids their rows will have once they are read.
  const rail = railItems([
    ...(before?.sent ?? []).flatMap((one): RailRow[] => {
      const own = isOwnMessage(one.text, one.turn !== undefined)
      const said: RailRow[] = one.answer !== undefined ? [{ said: one.answer }] : []
      return own ? [{ id: one.turn !== undefined ? `turn:${one.turn}` : String(one.at), sent: one.text, unread: one.at }, ...said] : said
    }),
    ...[...listed].map((e): RailRow => {
      const steered = steeredText(e)
      const message = steered ?? textOf(e)
      if (message === null) return null
      const own = (isTurnBoundary(e) || steered !== undefined) && isOwnMessage(message, steered === undefined)
      return own ? { id: idOf(e), sent: message } : isTurnBoundary(e) ? null : { said: message }
    }),
  ])
  // The open question the keys answer: the newest.
  const asking = [...shown].reverse().find(e => choiceRows?.rows.has(e) && choiceRows.rows.get(e)?.pick === undefined && !choiceRows.rows.get(e)?.passed)
  // The question the chat opened on, which takes the focus from the message box; one asked later does not.
  const openedOn = useRef<RunEvent | undefined | null>(null)
  if (openedOn.current === null && shown.length > 0) openedOn.current = asking
  // The reply that question is about: a chat opened on a plan for a yes shows the plan's top first.
  const openedAt = openedOn.current ? shown.slice(0, shown.indexOf(openedOn.current)).reverse().find(e => asked.has(e)) : undefined

  // A finished turn is its line and its answer (`turn-fold.ts`); the line opens it. A person who
  // asked for it in Settings sees every turn whole, and the line closes one.
  const turnsOpen = preferences.turnsOpen === true
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())
  const stillOpen = working || sending !== undefined || written !== '' || !lastEnded
  const whole = cutTurn.length > 0 ? [...cutTurn, ...events] : events
  const parts = turnParts(whole)
  const stopped = stoppedWork(whole)
  const folds = turnFolds(
    listed,
    e => ({
      boundary: isTurnBoundary(e),
      part: parts.partOf.get(e) ?? 0,
      steer: steeredText(e) !== undefined,
      reply: !isTurnBoundary(e) && steeredText(e) === undefined && textOf(e) !== null,
      // Where the agent used its browser is a step too: behind the line with the others.
      steps: steps.has(e) || e.kind === 'screen',
      kept: asked.has(e),
      failure: isFailure(e) || stopped.has(e),
    }),
    stillOpen ? parts.live : undefined,
  )
  const work = turnWork(whole)
  const foldKey = (fold: TurnFold<RunEvent>): string => `${fold.prompt ? idOf(fold.prompt) : 'before'}${fold.part > 0 ? `:${fold.part}` : ''}`
  const isFolded = (fold: TurnFold<RunEvent>): boolean => turnsOpen === toggled.has(foldKey(fold))
  // A turn's first part has its line under the prompt; a part the agent was woken for, before its first row.
  const foldByPrompt = new Map(folds.filter(fold => fold.part === 0).map(fold => [fold.prompt, fold]))
  const foldByFirst = new Map(folds.filter(fold => fold.part > 0).map(fold => [fold.first, fold]))
  const spans = folds.map(fold => ({ fold, from: fold.part > 0 ? listed.indexOf(fold.first) - 1 : fold.prompt ? listed.indexOf(fold.prompt) : -1, to: listed.indexOf(fold.last) }))
  // The folded turn a place between two rows is in: what stands there (a subagent's row) is behind the turn's line too.
  const foldedAt = (at: number): boolean => spans.some(span => span.from < at && at <= span.to && isFolded(span.fold))
  const foldLine = (fold: TurnFold<RunEvent> | undefined): ReactNode => {
    if (!fold) return null
    const key = foldKey(fold)
    return (
      <MessageScrollerItem key={`fold-${key}`} messageId={`fold-${key}`} className="-mx-1.5 flex items-start gap-2 rounded-sm px-1.5">
        <FoldLine
          ms={work.get(fold.prompt ?? cutTurn.find(isTurnBoundary))?.[fold.part]}
          continued={fold.continued}
          open={!isFolded(fold)}
          endedAt={fold.last.at}
          images={[...fold.hidden].flatMap(row => stepsImages(steps.get(row) ?? []))}
          onToggle={() => setToggled(was => new Set(was.has(key) ? [...was].filter(k => k !== key) : [...was, key]))}
        />
      </MessageScrollerItem>
    )
  }
  const behindFold = new Set(folds.filter(isFolded).flatMap(fold => [...fold.hidden]))
  // The part going on has its line too, counting, where its fold's line will be: under the prompt,
  // or, once the agent was woken, before the first row it made since.
  const lastPrompt = working ? [...listed].reverse().find(isTurnBoundary) : undefined
  // Stop was pressed on the turn going on: the last row says so until its end, whatever the agent does or waits on meanwhile.
  const stopping = working ? stopPressed(events) : undefined
  const livePart = lastPrompt !== undefined && parts.partOf.has(lastPrompt) ? parts.live : 0
  const liveFirst = livePart > 0 ? listed.slice(listed.indexOf(lastPrompt!) + 1).find(e => parts.partOf.get(e) === livePart && steeredText(e) === undefined) : undefined
  const liveItem = (id: string): ReactNode =>
    turnStart !== undefined && !settingUp ? (
      <MessageScrollerItem key={`working-${id}`} messageId={`fold-${id}`} className="-mx-1.5 flex items-start gap-2 rounded-sm px-1.5">
        <WorkingLine since={turnStart} />
      </MessageScrollerItem>
    ) : null
  const workingLine = (e: RunEvent): ReactNode => (e === lastPrompt && livePart === 0 ? liveItem(idOf(e)) : null)
  // A log whose prompt is its head (a subagent's) has the line under the head, from its start: before its first words too.
  const headLine = working && startedAt !== undefined && head !== undefined && lastPrompt === undefined ? liveItem('head') : null
  const wokenLine = (): ReactNode => (lastPrompt !== undefined && livePart > 0 ? liveItem(`${idOf(lastPrompt)}:${livePart}`) : null)

  return (
    <MessageScrollerProvider autoScroll={stick} defaultScrollPosition={openAt ?? (stick ? 'end' : 'start')}>
      <Glide working={working} onGlide={setGlide} />
      <KeepFollowing viewport={viewport} stick={stick} settling={openAt === 'end' && !openedAt && !texts.loaded} keyed={scrollKeyed} />
      <FollowSent sent={(sending === undefined || answeredInPlace ? 0 : 1) + queued.length} />
      {cut && onOlder && <OlderLines viewport={viewport} from={from} loading={loadingOlder} onOlder={onOlder} />}
      {/* A layer of its own: "Jump to latest" stays under the message box's bar. */}
      <MessageScroller className="isolate flex-1">
        <MessageScrollerViewport ref={viewport} preserveScrollOnPrepend={false} aria-label="Agent output" onKeyDown={event => void (SCROLL_KEYS.has(event.key) && scrollKeyed.current?.())} className={cn('scroll-pt-(--chat-top) scroll-pb-(--chat-bottom)', glide && 'scroll-smooth')}>
          {/* The rows start under the page's top bar, which lies over the log's start (ChatPane, `--chat-top`). */}
          {/* The chat's column: 16 in on a phone, 20 on a desktop, its words 4 in from the message box's edges, as T3 Code's are. */}
          {/* In a pane the column fills the pane, at any width it is given, and its right padding is
              less by the scroll bar's room (`--log-gutter`), so it stands as far from both of its edges. */}
          <MessageScrollerContent
            spacerClassName="order-last"
            className={cn('w-full gap-3 pt-[calc(var(--chat-top,0px)+1rem)] font-mono text-xs', evenEdges ? 'pr-[calc(--spacing(4)-var(--log-gutter,0px))] pl-4 md:pr-[calc(--spacing(5)-var(--log-gutter,0px))] md:pl-5' : 'mx-auto max-w-3xl px-4 md:px-5')}
          >
            {/* First in the page, so never the row the browser keeps in place when a row above
                it grows: a steps line opened at the log's end opens under the line, the line
                where it was, as Claude Code's does, not pushed up by the room held still. */}
            {/* As tall as the message box and "Jump to latest" over it, with a gap: at the end, the last line is above the arrow, never under it. */}
            <div ref={endRoom} data-testid="log-end-room" className="order-9998 h-[calc(var(--chat-bottom,0px)+4rem)] shrink-0 [overflow-anchor:none]" aria-hidden />
            {/* Over the first row while lines are before it: its place is kept, and it moves while they are read. */}
            {cut && (
              <div data-testid="older-lines" {...(loadingOlder ? { role: 'status', 'aria-label': 'Loading earlier messages' } : { 'aria-hidden': true })} className="flex h-5 shrink-0 items-center justify-center text-muted-foreground [overflow-anchor:none]">
                {loadingOlder && <Dots />}
              </div>
            )}
            {head && (
              <MessageScrollerItem messageId="head" className="-mx-1.5 rounded-sm px-1.5">
                {head}
              </MessageScrollerItem>
            )}
            {headLine}
            {listed.map((e, i, rows) => {
              const steered = steeredText(e)
              const message = steered ?? textOf(e)
              const choiceRow = choiceRows?.rows.get(e)
              const prev = i > 0 ? rows[i - 1] : undefined
              // The first of a run of same-kind rows carries the run's time. A subagent's row above
              // this one breaks the run.
              const chunkHead = !prev || started.has(i) || rowGroup(prev) !== rowGroup(e)
              const at = e.at
              // The user's own message: a prompt, or one the agent read as it worked.
              const own = (isTurnBoundary(e) && message !== null) || steered !== undefined
              // What the chat says for a row that is none of the above; nothing when the
              // terminal's own line is what it says (row-words.ts).
              const words = switches.words.get(e) ?? rowWords(e)
              // The prompt the agent was resumed with after an answer in its card: a box, not a message.
              const answer = own && message !== null ? answeredQuestion(message) : undefined
              const inPlace = e === answeredInPlace
              // The last row of a turn the agent finished: its copy and its time under it.
              const footer = footers.has(e) ? <ReplyFooter text={footers.get(e)!} at={at} /> : undefined
              return (
                <Fragment key={idOf(e)}>
                {i === 0 && !isTurnBoundary(e) && foldLine(foldByPrompt.get(undefined))}
                {foldLine(foldByFirst.get(e))}
                {e === liveFirst && wokenLine()}
                {!foldedAt(i) && startedRows(i)}
                {/* A message stands 18 under the row before it, the rows' 12 and 6 of its own, as far as T3 Code's stands under an answer. */}
                {!behindFold.has(e) && <MessageScrollerItem messageId={idOf(e)} data-prompt={(own && !answer) || undefined} className={`group/row relative flex items-start gap-2 ${rowBox(e)} ${answer || inPlace ? 'mt-1 mb-3' : own ? 'mt-1.5 first:mt-0' : ''}`}>
                  {answer ? (
                    <Answer {...answer} sent={sentWith(e, true)} />
                  ) : inPlace && sentAnswer ? (
                    <Answer {...sentAnswer} />
                  ) : own && message !== null ? (
                    <Prompt text={message} at={at} sent={sentWith(e, false)} images={e.kind === 'driver' && (e.event.type === 'start' || e.event.type === 'steered') ? e.event.images : undefined} fresh={e === sent} from={other(sentBy(e))} started={acted.startedBy.get(e)} />
                  ) : e.kind === 'end' && e.stopped ? (
                    <StoppedRule by={other(acted.stops.get(e)?.by)} hover={stoppedHover(acted.stops.get(e)?.by, acted.stops.get(e)?.at ?? e.at)} />
                  ) : message !== null ? (
                    // The agent's reply, shown whole, and the last of a finished turn with its footer.
                    footer ? (
                      <div className="group/reply flex min-w-0 flex-1 flex-col gap-1.5">
                        <Reply text={message} images={replyImages(e)} />
                        {footer}
                      </div>
                    ) : (
                      <Reply text={message} images={replyImages(e)} />
                    )
                  ) : steps.has(e) ? (
                    <ToolCalls steps={steps.get(e)!} />
                  ) : choiceRow?.passed ? (
                    <PassedChoice choice={choiceRow.choice} footer={footer} />
                  ) : choiceRow && choiceRow.pick === undefined && projectId !== undefined && agentId !== undefined ? (
                    // The question the agent waits on, answered here, under what it said.
                    written !== '' ? null : <div className="mt-1 flex min-w-0 flex-1 flex-col gap-2">
                      <AskedQuestion key={`${agentId}:${chatGate(choiceRow.choice)}`} projectId={projectId} agentId={agentId} question={choiceRow.choice} active={e === asking} focused={e === openedOn.current} onSaid={onSaid} focusNext={focusNext} />
                      {footer}
                    </div>
                  ) : choiceRow?.pick !== undefined ? (
                    // What was asked and what was picked. font-sans: a card, not log text.
                    <div className="flex min-w-0 flex-1 flex-col gap-1 font-sans">
                      <AnsweredChoice choice={choiceRow.choice} pick={choiceRow.pick} />
                      {footer}
                    </div>
                  ) : words ? (
                    // OpenAgent's own stop, for an update or to start again: who and when on hover, as a person's Stop has it.
                    <RowLine words={words} tone={rowTone(e)} hover={e.kind === 'end' && e.paused && e.by !== undefined ? stoppedHover(e.by, e.at) : undefined} />
                  ) : e.kind === 'screen' ? (
                    <ScreenRow label={e.label} onOpen={onOpenScreen && screenRows.live.has(e) ? onOpenScreen : undefined} />
                  ) : (
                    <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${rowTone(e) || 'text-foreground'}`}>
                      {(formatRunEvent(e) ?? '').trim()}
                    </span>
                  )}
                  {/* A line of steps, a message, a subagent's message or the rule of a stop has no time at its end, as Claude
                      Code's has none: the column it takes would narrow a message being written as it lands. */}
                  {!own && message === null && chunkHead && at !== undefined && footer === undefined && !steps.has(e) && !(e.kind === 'end' && e.stopped) && (
                    <Tooltip>
                      <TooltipTrigger render={<span className={TIME} />}>
                        {formatAge(at)}
                      </TooltipTrigger>
                      <TooltipContent>{new Date(at).toLocaleString()}</TooltipContent>
                    </Tooltip>
                  )}
                </MessageScrollerItem>}
                {isTurnBoundary(e) && (foldLine(foldByPrompt.get(e)) ?? workingLine(e))}
                </Fragment>
              )
            })}
            {liveFirst === undefined && wokenLine()}
            {startedRows(listed.length)}
            {written && (
              <MessageScrollerItem messageId="writing" className="-mx-1.5 flex items-start gap-2 rounded-sm px-1.5">
                <Writing text={written} />
              </MessageScrollerItem>
            )}
            {/* The moving row's place is kept when it has nothing to say (a message being written,
                the agent's turn over): nothing under it moves up when it goes, nor down when it comes. */}
            {(shown.length > 0 || head !== undefined) && (
              <div data-testid="live-line" className="-mx-1.5 flex min-h-5 shrink-0 items-center gap-2 rounded-sm px-1.5">
                {/* Under the reply as it streams, too: the agent is still at it, and T3 Code keeps its row there. */}
                {working && (settingUp && setup !== undefined ? <SessionLine setup={setup} /> : stopping !== undefined ? <StoppingLine by={other(stopping.by)} /> : !waitsOnItsOwn && (background && current === undefined ? <BackgroundLine tasks={background} /> : <LiveRow call={current} />))}
              </div>
            )}
            {queued.map(({ id, text, images, ...waiting }) => (
              <MessageScrollerItem key={`queued-${id}`} messageId={`queued-${id}`} className="-mx-1.5 flex items-start gap-2 rounded-sm px-1.5">
                <WaitingPrompt text={text} images={images} waiting={waiting} />
              </MessageScrollerItem>
            ))}
            {tail}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <PromptRail items={rail} viewport={viewport} byHand={() => scrollKeyed.current?.()} readBack={onReadBack} />
        <MessageScrollerButton className="data-[direction=end]:bottom-[calc(var(--chat-bottom,0px)+1.25rem)] data-[direction=start]:top-[calc(var(--chat-top,0px)+0.75rem)]" />
      </MessageScroller>
      {/* After the scroller, so the rows are measured and its own opening place is already applied. */}
      {openedAt && <OpenAtReply messageId={idOf(openedAt)} viewport={viewport} />}
    </MessageScrollerProvider>
  )
}
