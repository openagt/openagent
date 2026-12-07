import type { By, RunEvent } from '@openagt/hooks'
import { answeredQuestion } from '@openagt/hooks'
import { foldScreenRows, formatRunEvent, isPerson, type LogWindow } from '../../src/client.js'
import { sentBy, whoActed } from '../lib/who-acted.js'
import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react'
import { callSubagents, isAgentsOwn, subagentEvents, subagentReport, subagentRows, subagentSteps, subagentWait } from '../lib/subagents.js'
import { rowWords } from '../lib/row-words.js'
import { limitSwitches } from '../lib/limit-switches.js'
import { formatAge } from '../lib/format-date.js'
import { cn } from '../lib/utils.js'
import { AskedQuestion } from './AskedQuestion.js'
import { AnsweredChoice } from './AnsweredChoice.js'
import { blocksShownElsewhere, useMountedModules, withoutBlocks } from '../lib/use-modules.js'
import { SessionLine, type SessionSetup } from './SessionLine.js'
import { lastTurnEnded, stoppedWork, turnFolds, turnParts, turnWork, type TurnFold } from '../lib/turn-fold.js'
import { usePreferences } from '../lib/preferences.js'
import { SubagentSteps } from './SubagentLine.js'
import { BackgroundLine, Dots, LiveRow, ToolCalls, stepsImages } from './ToolCalls.js'
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip.js'
import { PromptRail } from './PromptRail.js'
import { railItems, type RailRow } from '../lib/prompt-rail.js'
import { isOwnMessage } from '../lib/sent-messages.js'
import {
  askedReplies,
  backgroundWait,
  chatGate,
  foldChoiceRows,
  foldSteps,
  inTurns,
  isFailure,
  isTurnBoundary,
  later,
  messageText,
  quietEnds,
  quotaChanges,
  replyBeforeEnd,
  replyImages,
  rowGroup,
  sentWith,
  shownAsRow,
  steeredText,
  stopPressed,
} from '../lib/session-log.js'
import { Answer, PassedChoice, Prompt, Reply, ReplyFooter, WaitingPrompt, Writing, type WaitingMessage } from './ChatMessages.js'
import { FoldLine, RowLine, ScreenRow, StoppedRule, StoppingLine, WorkingLine, stoppedHover } from './ChatLines.js'
import { FollowSent, Glide, KeepFollowing, OlderLines, OpenAtReply, SCROLL_KEYS, useEndKept, useGutterRead, usePlaceKept } from './ChatScroll.js'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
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

// A row's time: small, at the row's right edge, shown while the pointer is on the row. Its place
// is always there, so nothing moves when it shows.
const TIME = 'ml-auto shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100'

const NONE_QUEUED: readonly WaitingMessage[] = []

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

