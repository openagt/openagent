import type { ChoiceRequest, SessionEvent } from '../../../src/log/session-event.js'
import type { LogWindow } from '../../../src/log/log-window.js'
import { STOPPED_ACT, isPrompt, foldScreenRows, type By } from '../../../src/browser.js'
import { type QuestionAnswered, answeredQuestion } from '@openagt/agent-driver/browser'
import { Linked, cn, formatAge, useOptionsAt, usePreferences, useViewsAt } from '@openagt/ui/module'
import { blocksShownElsewhere, useMountedModules, withoutBlocks } from '@openagt/ui/module/sessions'
import { isPerson } from '../../../src/in-dashboard/log/by-words.js'
import { formatSessionEvent } from '../../../src/in-dashboard/log/event-line.js'
import type { Call, ToolStep } from '../lib/tool-calls.js'
import { fromScheduler, sentBy, whoActed } from '../lib/who-acted.js'
import { automationCommand, schedulerNews, schedulerPrinted, type PromptCards } from '../lib/scheduler-message.js'
import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react'
import { callSubagents, subagentEvents, subagentReport, subagentRows, subagentStarts, subagentSteps, subagentWait } from '../lib/subagents.js'
import { rowWords, type RowWords } from '../lib/row-words.js'
import { limitSwitches } from '../lib/limit-switches.js'
import { AskedQuestion } from './AskedQuestion.js'
import { AnsweredChoice } from './AnsweredChoice.js'
import { SessionLine, type SessionSetup } from './SessionLine.js'
import { lastTurnEnded, stoppedWork, turnFolds, turnParts, turnWork, type TurnFold } from '../lib/turn-fold.js'
import { SubagentSteps } from './SubagentLine.js'
import { answeredElsewhere, BackgroundLine, CallCards, Dots, LiveRow, ModuleMessage, StepPictureViewer, ToolCalls } from './ToolCalls.js'
import { PromptRail } from './PromptRail.js'
import { railItems } from '../lib/prompt-rail.js'
import {
  askedReplies,
  attachmentsSent,
  backgroundWait,
  chatGate,
  foldChoiceRows,
  foldSteps,
  inTurns,
  isFailure,
  messageText,
  quietEnds,
  usageLimitChanges,
  railRows,
  replyBeforeEnd,
  replyFooters,
  replyImages,
  rowGroup,
  shownAsRow,
  steeredText,
  stopPressed,
  turnWake,
  type ChoiceRow,
} from '../lib/session-log.js'
import { messageContexts, sentPrompt } from '../lib/sent-context.js'
import { splitAttachments } from '../lib/attachments.js'
import { ActBubble, Answer, Prompt, Reply, SchedulerMessage, ReplyFooter, WaitingPrompt, Writing, type WaitingMessage } from './ChatMessages.js'
import { FoldLine, Hovered, RowLine, ScreenRow, StoppedRule, StoppingLine, WorkingLine, stoppedHover } from './ChatLines.js'
import { restartStops, wentOnFrom, type RestartStop } from '../lib/restart-stop.js'
import { RestartCard } from './RestartCard.js'
import { Glide, KeepFollowing, OlderLines, OpenAtReply, SCROLL_KEYS, useEndKept, useGutterRead, usePlaceKept } from './ChatScroll.js'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from './ui/message-scroller.js'

// Presentational event log, shared by the live stream and past-session replay. Most events render as
// their human-readable line (the same formatter the terminal uses, so a `driver` turn reads
// "· Read  src/app.ts" rather than raw JSON). Some things get special rows:
//   - The message text: the user's prompt (`driver` `start`) and the agent's reply (`driver` `text`)
//     render their raw text inline, truncated to one line when long and expanding in place on click
//     (#476/#520).
//   - Everything the person did (a message, a press, a Stop) is a bubble on the right, and nothing
//     else is: the side says who did it (#2989). A new kind of action of the person is drawn so too.
//     An answer is the one exception: the question's card stays where it was, its picks marked (#3223). Only OpenAgent's scheduler writes there as well, for the person (SchedulerMessage).
//   - The agent's steps between two messages (`driver` `action` and `thought`): one folded line
//     for the whole run of them (ToolCalls), opening to one line per step.
//   - Choice gates, when the log knows its project: an open gate is the question's card, answered
//     in place (AskedQuestion: the module that asks draws it), when the log knows its agent too; a
//     resolved one collapses to the AnsweredChoice ✓ card and hides its "✓ chose" line.
//   - Screens: the newest open `screen` line at an address, before the session's end, is live: its
//     line opens the pane that shows the screen. An earlier one stays its one
//     line of text, and an `ended` one is hidden.
//   - A turn's end and the spend so far are not rows, and neither is a clean end or an end waiting
//     on an answer: the agent's last message, or its question, is how such a turn ends. A stopped
//     or failed end is a row.
//   - The reply a question follows is shown whole: it is what the question asks about.
//   - Subagents: the ones the agent provider started inside its session, read off the log's
//     `subagent` events. The ones started together are one group where the first was started, each
//     a row that opens the subagent beside the chat; the call that started one, and everything it
//     said and did, are its own and no row here.
// The rows sit in one centered column, as a chat's do, with no label saying each row's kind: the
// person's own is a bubble on the right, and every other row says what it is. The first of a run of
// same-kind rows carries the time its diary line was written, shown while the pointer is on the
// row, the same live, reloaded or replayed; a line written with no time shows none. Scrolling
// rides shadcn's Base UI message-scroller (#712): live follows the edge (`autoScroll`) but yields
// the moment the reader scrolls up, replay renders static from the top, and the "Jump to latest"
// chip is the scroller's own inert-when-not-scrollable button.

/** The row's colour: a failure is red (#1199), and everything else keeps the muted log tone. */
function rowTone(e: SessionEvent): string {
  return isFailure(e) ? 'text-danger' : ''
}

/**
 * The row's box. A failure is a painted block (#1508), findable from the scrollbar's distance, at a
 * whisper of alpha so the text keeps its contrast. It stands on the chat's column, its words 16 inside,
 * as the chat's cards and the person's messages do: its edges line up with theirs, on a phone and a
 * desktop alike. Every other row carries the same -mx/px pair, so its hover band and its words keep
 * the column.
 */
function rowBox(e: SessionEvent): string {
  return isFailure(e) ? 'rounded-lg bg-danger/10 px-4 py-2' : '-mx-1.5 rounded-sm px-1.5'
}

/** What the body of each row of a chat is told of the chat. */
interface ChatOfRows {
  /** The chat's own session, whose open question a row answers in place; none, and an open question is its log text. */
  asks?: { projectId: string; sessionId: string }
  /** The log's own project: whose queue and tickets its messages name. */
  projectId: string | undefined
  /** The agent is writing its next message: the question it will follow waits for it. */
  writing: boolean
  /** The open question the keys answer, and the one the chat opened on, which takes the focus. */
  asking: SessionEvent | undefined
  openedOn: SessionEvent | undefined
  onSaid: ((text: string) => void) | undefined
  focusNext: (() => void) | undefined
  /** The message being sent, as its prompt's row: it slides in. */
  sendingRow: SessionEvent | undefined
  /** Who stopped the session and when, and who started it. */
  acted: ReturnType<typeof whoActed>
  /** Who acted, when that is someone else than the session's person. */
  byOther: (by: By | undefined) => By | undefined
  /** The modules that show their automations' prompts as cards (`chat.promptCards`). */
  promptCards: readonly PromptCards[]
  /** Where OpenAgent stopped the session to restart, by the row that shows its card (`restart-stop.ts`). */
  restarts: ReadonlyMap<SessionEvent, RestartStop>
  /** What a screen's row opens: a live one's pane. */
  openScreen: (e: SessionEvent) => (() => void) | undefined
  /** The context each prompt's turn ran with, by the prompt. */
  contexts: ReturnType<typeof messageContexts>
  /** The rows of the turn the agent works on now: the modules' cards under their steps say so. */
  goingOn: ReadonlySet<SessionEvent>
}

/**
 * What a row of the chat draws, by what its event is: an answer to a question, the person's message, what they pressed,
 * where the agent was stopped, the agent's reply, a run of its steps, a question asked or answered, or a line in the chat's own
 * words (`words`), else the terminal's. `message`: the row's text, when it is a message; `own`, the person's;
 * `answer`, the answer it was, and `asked`, the question it answers; `answeredHere`, the answer just given in its question's place.
 */
function RowBody({ e, message, own, answer, asked, answeredHere, footer, cards, steps, choiceRow, words, chat }: { e: SessionEvent; message: string | null; own: boolean; answer: QuestionAnswered | undefined; asked: ChoiceRequest | undefined; answeredHere: QuestionAnswered | undefined; footer: ReactNode; /** Under a folded turn's answer: the modules' cards of the steps behind its line. */ cards?: ReactNode; steps: ToolStep[] | undefined; choiceRow: ChoiceRow | undefined; words: RowWords | undefined; chat: ChatOfRows }) {
  const { acted, byOther } = chat
  const sent = sentPrompt(e, chat.contexts.get(e))
  const askedIn = (choice: ChoiceRequest | undefined) => (choice && chat.asks ? { choice, ...chat.asks } : undefined)
  if (answer) return <Answer {...answer} asked={askedIn(asked)} sent={sent} from={byOther(sentBy(e))} />
  if (answeredHere) return <Answer {...answeredHere} asked={askedIn(choiceRow?.choice)} />
  if (own && message !== null) {
    if (fromScheduler(e)) return <SchedulerMessage news={schedulerNews(e, chat.promptCards)} text={schedulerPrinted(e) ?? message} sent={sent} command={automationCommand(e)} projectId={chat.projectId} at={e.at} started={e === acted.scheduled} />
    return (
      <ModuleMessage text={message} at={e.at}>
        <Prompt text={message} at={e.at} sent={sent} attachments={attachmentsSent(e)} fresh={e === chat.sendingRow} from={byOther(sentBy(e))} />
      </ModuleMessage>
    )
  }
  // OpenAgent's own stop to restart: its card, who and when on hover, and whether the session went on. An update's is no row.
  const restart = chat.restarts.get(e)
  if (restart) return <RestartCard stop={restart} hover={stoppedHover({ openagent: 'restart' }, e.at)} />
  if (e.kind === 'act') return <ActBubble words={e.act} at={e.at} from={byOther(e.by)} />
  // A person's Stop stands where the agent stopped, at the time it was pressed.
  const stop = acted.stops.get(e)
  if (stop) return <ActBubble words={STOPPED_ACT} at={stop.at ?? e.at} from={byOther(stop.by)} />
  if (e.kind === 'end' && e.stopped) return <StoppedRule hover={stoppedHover(undefined, e.at)} />
  if (message !== null) {
    // The agent's reply, shown whole, and the last of a finished turn with what its folded steps made and its footer.
    if (!footer && !cards) return <Reply text={message} images={replyImages(e)} />
    return (
      <div className="group/reply flex min-w-0 flex-1 flex-col gap-1.5">
        <Reply text={message} images={replyImages(e)} />
        {cards}
        {footer}
      </div>
    )
  }
  if (steps) return <ToolCalls steps={steps} live={chat.goingOn.has(e)} />
  if (choiceRow && choiceRow.pick === undefined && chat.asks) {
    // The question the agent waits on, answered here, under what it said; or one the person sent a message to instead.
    if (chat.writing && !choiceRow.passed) return null
    const { projectId, sessionId } = chat.asks
    return (
      <div className="mt-1 flex min-w-0 flex-1 flex-col gap-2">
        <AskedQuestion key={`${sessionId}:${chatGate(choiceRow.choice)}`} projectId={projectId} sessionId={sessionId} question={choiceRow.choice} active={e === chat.asking} focused={e === chat.openedOn} onSaid={chat.onSaid} focusNext={chat.focusNext} answered={choiceRow.passed ? 'message' : undefined} />
        {footer}
      </div>
    )
  }
  if (choiceRow?.pick !== undefined) {
    // What was asked and what was picked. font-sans: a card, not log text.
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-1 font-sans">
        <AnsweredChoice choice={choiceRow.choice} pick={choiceRow.pick} auto={choiceRow.auto} />
        {footer}
      </div>
    )
  }
  if (words) return <RowLine words={words} tone={rowTone(e)} />
  if (e.kind === 'screen') return <ScreenRow label={e.label} onOpen={chat.openScreen(e)} />
  return <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${rowTone(e) || 'text-foreground'}`}><Linked text={(formatSessionEvent(e) ?? '').trim()} /></span>
}

/** A row of the chat that is no event's own: it stands on the chat's column as every row does (`rowBox`). */
const ROW = '-mx-1.5 flex items-start gap-2 rounded-sm px-1.5'

// A row's time: small, at the row's right edge, shown while the pointer is on the row. Its place
// is always there, so nothing moves when it shows.
const TIME = 'ml-auto shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100'

const NONE_QUEUED: readonly WaitingMessage[] = []

export function EventList({
  events,
  writing = '',
  thinking = '',
  sending,
  sendingAttachments,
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
  sessionId,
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
  events: SessionEvent[]
  /** `events` are the end of a longer log (`src/log/log-window.ts`): where they start in it, how many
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
  /** What the agent is thinking, as far as it has got: the live row says it, as it says a whole
   *  thought that is the newest step. Never an event: the whole thought replaces it. */
  thinking?: string
  /** A message just sent: its turn's prompt row, the first in a session with no prompt yet, until the
   *  prompt's own line arrives and takes the same row. Being a prompt, the scroller brings it into view. */
  sending?: string | undefined
  /** The images and files that message goes with, by the names the dashboard kept them under (`attachments.ts`). */
  sendingAttachments?: string[] | undefined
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
  sessionId?: string | undefined
  /** Whom the session is for, by GitHub username, on a computer shared by a team: a message someone else sent says who.
   *  `null` while the page does not know it yet: no message and no Stop says who until it does, so the
   *  person's own messages are not named for a moment, then moved up. */
  person?: string | null | undefined
  /** Told what an answer said to the agent, so the chat can show it at once. */
  onSaid?: ((text: string) => void) | undefined
  /** Given the focus once a question is answered from its card: the message box. */
  focusNext?: (() => void) | undefined
  /** What is set up for the agent before it begins: while that goes on, the chat's last row names its step. */
  setup?: SessionSetup | undefined
  /** Open a subagent beside the chat, by its row's key: what a subagent's row does on a click. */
  onOpenSubagent?: ((key: string) => void) | undefined
  /** Show the session's live screen: what the row of a live screen does on a click. Without it, the
   *  row is a line of text. */
  onOpenScreen?: (() => void) | undefined
}) {
  // The fenced blocks a module shows elsewhere: ask's question block, which its card asks.
  const texts = useMountedModules()
  const elsewhere = blocksShownElsewhere(texts)
  const choiceRows = useMemo(() => (projectId ? foldChoiceRows(events) : undefined), [projectId, events])
  const screenRows = useMemo(() => foldScreenRows(events), [events])
  const quietEnded = useMemo(() => quietEnds(events), [events])
  // Who stopped the session where it was stopped and when, and the scheduler that started it.
  const acted = useMemo(() => whoActed(events, (before?.from ?? 0) === 0), [events, before?.from])
  // Where OpenAgent stopped it to start again; the prompt it went on with is said by that stop's row, and is none of its own.
  const restarts = useMemo(() => restartStops(events), [events])
  // A message or a Stop by someone else than the session's person says who; theirs, nothing, and
  // none says who while the person is not known yet.
  const byOther = (by: By | undefined): By | undefined => (by !== undefined && person !== null && !isPerson(by, person) ? by : undefined)
  // The lines start after the log's first: they open no session, and their first turn may have begun before them.
  const from = before?.from ?? 0
  const cut = from > 0
  // Of the turn they start in: its prompt.
  const earlier = before?.earlier
  const cutTurn = useMemo(() => (cut ? (earlier ?? []).filter(isPrompt) : []), [cut, earlier])
  // Whether the last turn ended, by the log: until it has, it is shown whole.
  const lastEnded = useMemo(() => lastTurnEnded(events), [events])
  // A prompt is known by its turn, so the message being sent is the row its own line becomes; any
  // other row by its line's place in the whole log, so it stays the same row when the lines before it are read.
  const turnsBefore = before?.turns ?? 0
  const { rowIds, turns } = useMemo(() => {
    let turns = turnsBefore
    return { rowIds: new Map(events.map((e, at) => [e, isPrompt(e) ? `turn:${++turns}` : String(from + at)])), turns }
  }, [events, from, turnsBefore])
  const asked = useMemo(() => askedReplies(events), [events])
  // While the agent works, what it writes next glides the page up rather than moving it in one jump
  // (the scroller follows with the viewport's own scroll behavior): from its second frame on, so
  // the chat opens at its place at once and never glides through its whole history.
  const [glide, setGlide] = useState(false)
  // The agent provider's own subagents, and what of the log their rows say instead.
  const subagentCalls = useMemo(() => callSubagents(events), [events])
  const subagentsOwn = useMemo(() => subagentEvents(events), [events])
  // The calls that started them: no rows, they part the steps around where each subagent's row stands.
  const subagentStarted = useMemo(() => subagentStarts(events), [events])
  // An answer just given to the question the chat asks: it stands where the card was until the
  // agent's own line of it arrives in that same place, as Claude Code on the web answers in place.
  // It is no message at the end, which came and then went back up.
  const sentAnswer = sending !== undefined ? answeredQuestion(sending) : undefined
  const answeredInPlace = sentAnswer && choiceRows ? [...choiceRows.rows].find(([, row]) => row.pick === undefined && row.choice.title === sentAnswer.question)?.[0] : undefined
  // The message just sent, as the prompt line its session is about to write: dated when it was sent, so
  // the line under it comes and counts from then, the moment a message is sent, not seconds later
  // when the session writes its first line.
  const sentAt = useMemo(() => (sending !== undefined ? (sendingAt ?? new Date().toISOString()) : undefined), [sending, sendingAt])
  // Its row holds no time, as one being sent shows none.
  const sendingRow: SessionEvent | undefined = sending !== undefined ? { kind: 'driver', event: { type: 'start', prompt: sending, ...splitAttachments(sendingAttachments ?? []) } } : undefined
  // Every event that is a row, and every quiet end, in their turns: `rows` is what of them is drawn.
  // A usage limit OpenAgent went on from on another account by itself: one calm line, not the limit's rows.
  const switches = useMemo(() => limitSwitches(events), [events])
  const usageLimitRows = useMemo(() => usageLimitChanges(events.filter(e => !switches.hidden.has(e))), [events, switches])
  const rowEvents = inTurns(events, answeredInPlace ? undefined : sendingRow, cut).filter(e => shownAsRow(e) && !(e.kind === 'driver' && e.event.type === 'rate-limit' && !usageLimitRows.has(e)) && !switches.hidden.has(e) && !choiceRows?.hidden.has(e) && !screenRows.hidden.has(e) && (!subagentsOwn.has(e) || subagentStarted.has(e)))
  const contexts = useMemo(() => messageContexts(events, before), [events, before])
  // Every event and the message just sent: what the turn going on is read off.
  const withSending = sendingRow === undefined ? events : [...events, sendingRow]
  // The text of a row's message: the reply a question follows, or may yet, without the question's block.
  const replyBeforeQuestion = useMemo(() => replyBeforeEnd(events), [events])
  const textOf = (e: SessionEvent): string | null => {
    const text = messageText(e)
    return text !== null && (asked.has(e) || e === replyBeforeQuestion) ? withoutBlocks(text, elsewhere) : text
  }
  // A reply that was only its question's block is no row: the card under it is the question. A message of images or files alone is one.
  // A run of the agent's steps is one row, its first. The call going on now is no row yet: the chat's last row says it, as T3 Code's does.
  const written = withoutBlocks(writing, elsewhere)
  const unfoldedRows = rowEvents.filter(e => !quietEnded.has(e) && (textOf(e) !== '' || attachmentsSent(e) !== undefined))
  const preferences = usePreferences()
  const { rows, steps, current: stepGoingOn } = foldSteps(unfoldedRows, working && !written, preferences.showThinking !== false, e => subagentStarted.has(e))
  // What the agent is thinking, as far as it has got, is the step going on: no call goes on while it thinks.
  const current: ToolStep | undefined = thinking !== '' && preferences.showThinking !== false ? { type: 'thought', text: thinking } : stepGoingOn
  // A step just ended and the next not begun: the live row has nothing to say that the line above does not.
  const newest = unfoldedRows[unfoldedRows.length - 1]
  const betweenSteps = !written && current === undefined && newest?.kind === 'driver' && (newest.event.type === 'action' || newest.event.type === 'output')
  // Nothing has come since the prompt, not even a thought that is no row: the agent is starting.
  const starting = unfoldedRows.length > 0 && isPrompt(unfoldedRows[unfoldedRows.length - 1]!)
  // When the turn going on began: the line under its prompt counts from there, or from the agent's
  // wake after its turn ended while its subagents worked (`turnWake`): a part of its own.
  const woken = turnWake(withSending)
  // Or the turn stays open with the main agent blocked on its subagents' calls, idle all the same
  // (`subagentWait`), with the same blank line; its turn never ended, and its line goes on counting.
  const waitsOnItsOwn = woken.idle || subagentWait(events)
  // A turn the person began by sending a message counts from the send, not from its prompt line,
  // which its session writes seconds later: the count would go back to nothing when that line came.
  const lastSent = useRef<string | undefined>(undefined)
  if (sentAt !== undefined) lastSent.current = sentAt
  const newestPrompt = [...unfoldedRows].reverse().find(isPrompt)
  const sentTurn = lastSent.current !== undefined && newestPrompt !== undefined && newestPrompt !== sendingRow && withSending.find(e => isPrompt(e) && e !== sendingRow && e.at !== undefined && e.at > lastSent.current!) === newestPrompt
  const turnStart = woken.wokeAt ?? (sentTurn || (sendingRow !== undefined && newestPrompt === sendingRow) ? lastSent.current : newestPrompt?.at) ?? cutTurn.find(isPrompt)?.at ?? startedAt ?? unfoldedRows[unfoldedRows.length - 1]?.at
  // A row is known by its event's place in the whole log, not among the rows shown: a row that
  // stops being shown (an end the session went on after) then changes no other row's identity, and
  // the scroller keeps its place. A message just sent is the next turn's.
  const idOf = (e: SessionEvent): string => rowIds.get(e) ?? `turn:${turns + 1}`
  const subagentList = subagentRows(events, working)
  // A prompt or the agent's own words part them: what it started after saying something comes after those words.
  const reports = new Map(subagentCalls.flatMap(call => {
    const report = subagentReport(events, call.id)
    return report !== undefined ? [[`call:${call.id}`, report] as const] : []
  }))
  const background = working ? backgroundWait(withSending) : undefined
  // Once the agent provider said its session began, it is set up: what goes on is its own thinking.
  const begun = cut || events.some(e => e.kind === 'agent-provider-session')
  const subagentsAt = subagentSteps(rows, subagentList, e => isPrompt(e) || steps.has(e) || (e.kind === 'driver' && e.event.type === 'text'))
  const startedRows = (at: number): ReactNode => {
    // What a subagent sent is on its own row: no row for the message.
    const group = subagentsAt.get(at)
    if (!group) return null
    const first = group[0]!
    return (
      <MessageScrollerItem key={`subagent-agent-${first.key}`} messageId={`subagent-agent-${first.key}`} className={`group/row ${ROW}`}>
        <SubagentSteps rows={group} reports={reports} onOpen={onOpenSubagent} />
      </MessageScrollerItem>
    )
  }
  // The session is being set up: the agent works and its first prompt is all there is. The chat's
  // last row then names the step going on now, as T3 Code's "Starting Claude"; once the agent began, the chat has no line for it.
  const settingUp = setup !== undefined && !cut && working && !written && starting && !begun && unfoldedRows.filter(isPrompt).length === 1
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
  // The last turn's copy and time wait for its words: a message still coming in word by word has not ended on the page.
  const footers = replyFooters(rows, textOf, e => choiceRows?.rows.get(e), !working && sending === undefined)
  // The jump list at the chat's left (#2503): each message the person sent, with the agent's last words of its turn;
  // first the ones before the lines the chat holds, known by the ids their rows will have once they are read.
  const rail = railItems(railRows(before?.sent ?? [], rows, textOf, idOf))
  // The open question the keys answer: the newest.
  const asking = [...rows].reverse().find(e => choiceRows?.rows.has(e) && choiceRows.rows.get(e)?.pick === undefined && !choiceRows.rows.get(e)?.passed)
  // The question the chat opened on, which takes the focus from the message box; one asked later does not.
  const openedOn = useRef<SessionEvent | undefined | null>(null)
  if (openedOn.current === null && rows.length > 0) openedOn.current = asking
  // The reply that question is about: a chat opened on a plan for a yes shows the plan's top first.
  const openedAt = openedOn.current ? rows.slice(0, rows.indexOf(openedOn.current)).reverse().find(e => asked.has(e)) : undefined

  // A finished turn is its line and its answer (`turn-fold.ts`); the line opens it. A person who
  // asked for it in Settings sees every turn whole, and the line closes one.
  const turnsOpen = preferences.turnsOpen === true
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())
  const stillOpen = working || sending !== undefined || written !== '' || !lastEnded
  const fromTurnStart = cutTurn.length > 0 ? [...cutTurn, ...events] : events
  const parts = turnParts(fromTurnStart)
  const stopped = stoppedWork(fromTurnStart)
  // A message a module sent for the person and says was answered in its own place (`chat.message`'s
  // `answered`: a comment on a design, in its thread): what the agent said last in that part of the
  // turn says it again, and goes behind the part's line. Judged by the commands the part ran.
  const messageViews = useViewsAt('chat.message', projectId)
  const promptCardsOptions = useOptionsAt('chat.promptCards', projectId)
  const promptCards = useMemo(() => promptCardsOptions.map(({ option }) => option), [promptCardsOptions])
  const saidElsewhere = new Set<SessionEvent>()
  {
    let opener: { text: string; part: number } | undefined
    let ran: { command: string; failed?: true }[] = []
    let last: SessionEvent | undefined
    const close = (): void => {
      const text = opener?.text
      if (last !== undefined && text !== undefined && messageViews.some(view => answeredElsewhere(view, text, ran))) saidElsewhere.add(last)
      ran = []
      last = undefined
    }
    for (const e of rows) {
      const part = parts.partOf.get(e) ?? 0
      const sent = isPrompt(e) || steeredText(e) !== undefined ? textOf(e) : null
      if (sent !== null) {
        close()
        opener = { text: sent, part }
        continue
      }
      // Woken again after its end, the turn is in a part of its own, which answers nothing.
      if (opener && part !== opener.part) {
        close()
        opener = undefined
      }
      for (const step of steps.get(e) ?? []) if (step.type === 'action' && step.detail !== undefined) ran.push({ command: step.whole ?? step.detail, ...(step.output?.failed === true ? { failed: true as const } : {}) })
      if (textOf(e) !== null) last = e
    }
    close()
  }
  const folds = turnFolds(
    rows,
    e => ({
      boundary: isPrompt(e),
      part: parts.partOf.get(e) ?? 0,
      steer: steeredText(e) !== undefined,
      reply: !isPrompt(e) && steeredText(e) === undefined && textOf(e) !== null,
      // Where the agent used its browser is a step too: behind the line with the others.
      steps: steps.has(e) || e.kind === 'screen',
      kept: asked.has(e),
      failure: isFailure(e) || stopped.has(e),
      aside: saidElsewhere.has(e),
    }),
    stillOpen ? parts.live : undefined,
  )
  const work = turnWork(fromTurnStart)
  const foldKey = (fold: TurnFold<SessionEvent>): string => `${fold.prompt ? idOf(fold.prompt) : 'before'}${fold.part > 0 ? `:${fold.part}` : ''}`
  // By its last row: a prompt read later, as the reader scrolls up, renames the turn that began before the rows shown.
  const isFolded = (fold: TurnFold<SessionEvent>): boolean => turnsOpen === toggled.has(idOf(fold.last))
  // A turn's first part has its line under the prompt; a part the agent was woken for, before its first row.
  const foldByPrompt = new Map(folds.filter(fold => fold.part === 0).map(fold => [fold.prompt, fold]))
  const foldByFirst = new Map(folds.filter(fold => fold.part > 0).map(fold => [fold.first, fold]))
  const spans = folds.map(fold => ({ fold, from: fold.part > 0 ? rows.indexOf(fold.first) - 1 : fold.prompt ? rows.indexOf(fold.prompt) : -1, to: rows.indexOf(fold.last) }))
  // The folded turn a place between two rows is in: what stands there (a subagent's row) is behind the turn's line too.
  const foldedAt = (at: number): boolean => spans.some(span => span.from < at && at <= span.to && isFolded(span.fold))
  /** The commands of the steps behind a fold's line. */
  const foldCalls = (fold: TurnFold<SessionEvent>): ({ type: 'action' } & Call)[] => [...fold.hidden].flatMap(e => (steps.get(e) ?? []).filter((step): step is { type: 'action' } & Call => step.type === 'action'))
  const foldLine = (fold: TurnFold<SessionEvent> | undefined): ReactNode => {
    if (!fold) return null
    const key = foldKey(fold)
    const last = idOf(fold.last)
    // Its answer behind the line with the rest, the modules' cards of its steps stand under the line.
    const cards = fold.aside && isFolded(fold) ? foldCalls(fold) : []
    return (
      <MessageScrollerItem key={`fold-${key}`} messageId={`fold-${key}`} className={cn(ROW, cards.length > 0 && 'flex-col items-stretch gap-1.5')}>
        <FoldLine
          ms={work.get(fold.prompt ?? cutTurn.find(isPrompt))?.[fold.part]}
          // The turn OpenAgent went on with after it started again continues the one it stopped.
          continued={fold.continued || (fold.part === 0 && wentOnFrom(fold.prompt ?? cutTurn.find(isPrompt)))}
          open={!isFolded(fold)}
          endedAt={fold.last.at}
          onToggle={() => setToggled(was => new Set(was.has(last) ? [...was].filter(k => k !== last) : [...was, last]))}
        />
        {cards.length > 0 && <CallCards calls={cards} answer />}
      </MessageScrollerItem>
    )
  }
  const behindFold = new Set(folds.filter(isFolded).flatMap(fold => [...fold.hidden]))
  // A folded turn's answer has the modules' cards of the steps behind its line under it: what the
  // turn made (a design) stays in sight with the answer, one click from its steps.
  const foldedCalls = new Map<SessionEvent, ({ type: 'action' } & Call)[]>()
  for (const fold of folds) {
    if (!isFolded(fold) || fold.aside || textOf(fold.last) === null) continue
    const calls = foldCalls(fold)
    if (calls.length > 0) foldedCalls.set(fold.last, calls)
  }
  // The part going on has its line too, counting, where its fold's line will be: under the prompt,
  // or, once the agent was woken, before the first row it made since.
  const lastPrompt = working ? [...rows].reverse().find(isPrompt) : undefined
  // The rows of the turn going on, from its prompt or since the agent was woken: what their steps made is new.
  const goingOn = new Set(working ? rows.slice(lastPrompt !== undefined ? rows.indexOf(lastPrompt) + 1 : 0).filter(e => (parts.partOf.get(e) ?? 0) >= parts.live) : [])
  // Stop was pressed on the turn going on: the last row says so until its end, whatever the agent does or waits on meanwhile.
  const stopping = working ? stopPressed(events) : undefined
  const livePart = lastPrompt !== undefined && parts.partOf.has(lastPrompt) ? parts.live : 0
  const liveFirst = livePart > 0 ? rows.slice(rows.indexOf(lastPrompt!) + 1).find(e => parts.partOf.get(e) === livePart && steeredText(e) === undefined) : undefined
  const liveItem = (id: string): ReactNode =>
    turnStart !== undefined && !settingUp ? (
      <MessageScrollerItem key={`working-${id}`} messageId={`fold-${id}`} className={ROW}>
        <WorkingLine since={turnStart} />
      </MessageScrollerItem>
    ) : null
  const workingLine = (e: SessionEvent): ReactNode => (e === lastPrompt && livePart === 0 ? liveItem(idOf(e)) : null)
  // A log whose prompt is its head (a subagent's) has the line under the head, from its start: before its first words too.
  const headLine = working && startedAt !== undefined && head !== undefined && lastPrompt === undefined ? liveItem('head') : null
  const wokenLine = (): ReactNode => (lastPrompt !== undefined && livePart > 0 ? liveItem(`${idOf(lastPrompt)}:${livePart}`) : null)
  // What every row's body is told of the chat.
  const chat: ChatOfRows = {
    ...(projectId !== undefined && sessionId !== undefined ? { asks: { projectId, sessionId } } : {}),
    projectId,
    writing: written !== '',
    asking,
    openedOn: openedOn.current ?? undefined,
    onSaid,
    focusNext,
    sendingRow,
    acted,
    byOther,
    promptCards,
    restarts: restarts.stops,
    openScreen: e => (onOpenScreen && screenRows.live.has(e) ? onOpenScreen : undefined),
    contexts,
    goingOn,
  }

  return (
    // A picture of the steps opened stays open while its row goes behind its turn's line.
    <StepPictureViewer>
      <MessageScrollerProvider autoScroll={stick} defaultScrollPosition={openAt ?? (stick ? 'end' : 'start')}>
        <Glide working={working} onGlide={setGlide} />
        {cut && onOlder && <OlderLines viewport={viewport} from={from} loading={loadingOlder} onOlder={onOlder} />}
        {/* A layer of its own: "Jump to latest" stays under the message box's bar. */}
        <MessageScroller className="isolate flex-1">
          <MessageScrollerViewport ref={viewport} preserveScrollOnPrepend={false} aria-label="Agent output" onKeyDown={event => void (SCROLL_KEYS.has(event.key) && scrollKeyed.current?.())} className={cn('scroll-pt-(--chat-top) scroll-pb-(--chat-bottom)', glide && 'motion-safe:scroll-smooth')}>
            {/* The rows start under the page's top bar, which lies over the log's start (ChatPane, `--chat-top`). */}
            {/* The chat's column: 16 in on a phone, 32 on a desktop, its words 16 in from the message box's edges, as Claude Code on the web's are (his pick, 12-09): the box is the wider of the two. */}
            {/* In a pane the column fills the pane, at any width it is given, and its right padding is
                less by the scroll bar's room (`--log-gutter`), so it stands as far from both of its edges. */}
            <MessageScrollerContent
              spacerClassName="order-last"
              className={cn('w-full gap-3 pt-[calc(var(--chat-top,0px)+1rem)] font-mono text-xs', evenEdges ? 'pr-[calc(--spacing(4)-var(--log-gutter,0px))] pl-4 md:pr-[calc(--spacing(8)-var(--log-gutter,0px))] md:pl-8' : 'mx-auto max-w-3xl px-4 md:px-8')}
            >
              {/* First in the page, so never the row the browser keeps in place when a row above
                  it grows: a steps line opened at the log's end opens under the line, the line
                  where it was, as Claude Code's does, not pushed up by the room held still. */}
              {/* As tall as the message box, and 16 more: with the rows the last answer keeps under its words (its presses, the line of the step going on), the last word stands about 100 over the box (his pick, 12-09: with room for "Jump to latest" too it stood 146 over it, and the arrow is not shown at the end). */}
              <div ref={endRoom} data-testid="log-end-room" className="order-9998 h-[calc(var(--chat-bottom,0px)+1rem)] shrink-0 [overflow-anchor:none]" aria-hidden />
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
              {rows.map((e, i) => {
                const steered = steeredText(e)
                const message = steered ?? textOf(e)
                const choiceRow = choiceRows?.rows.get(e)
                const prev = i > 0 ? rows[i - 1] : undefined
                // The first of a run of same-kind rows carries the session's time. A subagent's row above
                // this one breaks the session.
                const chunkHead = !prev || subagentsAt.has(i) || rowGroup(prev) !== rowGroup(e)
                const at = e.at
                // The user's own message: a prompt, or one the agent read as it worked.
                const own = (isPrompt(e) && message !== null) || steered !== undefined
                // What the chat says for a row that is none of the above; nothing when the
                // terminal's own line is what it says (row-words.ts).
                const words = switches.words.get(e) ?? rowWords(e)
                // The prompt the agent was resumed with after an answer in its card: a box, not a message.
                const answer = own && message !== null ? answeredQuestion(message) : undefined
                const inPlace = e === answeredInPlace
                // What the person did that is no message: a press, a Stop, a choice picked. Its bubble stands at the row's right edge, with no time beside it.
                const pressed = e.kind === 'act' || acted.stops.has(e)
                const picked = choiceRow?.pick !== undefined && !choiceRow.auto
                // The last row of a turn the agent finished: its copy and its time under it.
                const footer = footers.has(e) ? <ReplyFooter text={footers.get(e)!} at={at} /> : undefined
                return (
                  <Fragment key={idOf(e)}>
                  {i === 0 && !isPrompt(e) && foldLine(foldByPrompt.get(undefined))}
                  {foldLine(foldByFirst.get(e))}
                  {e === liveFirst && wokenLine()}
                  {!foldedAt(i) && startedRows(i)}
                  {/* A message stands 18 under the row before it, the rows' 12 and 6 of its own, as far as T3 Code's stands under an answer. */}
                  {!behindFold.has(e) && !restarts.said.has(e) && <MessageScrollerItem messageId={idOf(e)} data-prompt={(own && !answer) || undefined} className={`group/row relative flex items-start gap-2 ${rowBox(e)} ${answer || inPlace ? 'mt-1 mb-3' : own || pressed ? 'mt-1.5 first:mt-0' : ''}`}>
                    <RowBody e={e} message={message} own={own} answer={answer} asked={choiceRows?.asked.get(e)} answeredHere={inPlace ? sentAnswer : undefined} footer={footer} cards={foldedCalls.has(e) ? <CallCards calls={foldedCalls.get(e)!} answer /> : undefined} steps={steps.get(e)} choiceRow={choiceRow} words={words} chat={chat} />
                    {/* A line of steps, a message, a subagent's message or the rule of a stop has no time at its end, as Claude
                        Code's has none: the column it takes would narrow a message being written as it lands. */}
                    {!own && !pressed && !picked && message === null && chunkHead && at !== undefined && footer === undefined && !steps.has(e) && !(e.kind === 'end' && e.stopped) && !restarts.stops.has(e) && (
                      <Hovered hover={new Date(at).toLocaleString()} className={TIME}>
                        {formatAge(at)}
                      </Hovered>
                    )}
                  </MessageScrollerItem>}
                  {isPrompt(e) && (foldLine(foldByPrompt.get(e)) ?? workingLine(e))}
                  </Fragment>
                )
              })}
              {liveFirst === undefined && wokenLine()}
              {startedRows(rows.length)}
              {written && (
                <MessageScrollerItem messageId="writing" className={ROW}>
                  <Writing text={written} />
                </MessageScrollerItem>
              )}
              {/* The moving row's place is kept when it has nothing to say (a message being written,
                  the agent's turn over): nothing under it moves up when it goes, nor down when it comes. */}
              {(rows.length > 0 || head !== undefined) && (
                <div data-testid="live-line" className="-mx-1.5 flex min-h-5 shrink-0 items-center gap-2 rounded-sm px-1.5">
                  {/* Under the reply as it streams, too: the agent is still at it, and T3 Code keeps its row there. */}
                  {working && (settingUp && setup !== undefined ? <SessionLine setup={setup} /> : stopping !== undefined ? <StoppingLine by={byOther(stopping.by)} /> : !waitsOnItsOwn && (background && current === undefined ? <BackgroundLine tasks={background} /> : !betweenSteps && <LiveRow step={current} />))}
                </div>
              )}
              {queued.map(({ id, text, attachments, ...waiting }) => (
                <MessageScrollerItem key={`queued-${id}`} messageId={`queued-${id}`} className={ROW}>
                  <WaitingPrompt text={text} attachments={attachments} waiting={waiting} />
                </MessageScrollerItem>
              ))}
              {tail}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <PromptRail items={rail} viewport={viewport} byHand={() => scrollKeyed.current?.()} readBack={onReadBack} />
          <MessageScrollerButton className="data-[direction=end]:bottom-[calc(var(--chat-bottom,0px)+1.25rem)] data-[direction=start]:top-[calc(var(--chat-top,0px)+0.75rem)]" />
        </MessageScroller>
        {/* After the scroller, so the rows are measured and its own opening place is already applied. */}
        <KeepFollowing viewport={viewport} stick={stick} sent={(sending === undefined || answeredInPlace ? 0 : 1) + queued.length} settling={openAt === 'end' && !openedAt && !texts.loaded} question={asking && written === '' ? idOf(asking) : undefined} keyed={scrollKeyed} />
        {openedAt && <OpenAtReply messageId={idOf(openedAt)} viewport={viewport} />}
      </MessageScrollerProvider>
    </StepPictureViewer>
  )
}

