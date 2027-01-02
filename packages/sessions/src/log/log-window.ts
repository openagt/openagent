import { limitGoOn } from './go-on.js'
import type { AgentEvent, SessionEvent } from './session-event.js'
import { byField, type By } from '../by.js'

// The part of a session's log its page holds. A session's log only grows, and a page that was sent all of
// it, from its first line, before it showed anything waited longer the longer the session was: 1,800
// lines and 1.2 MB for a session of two hours, most of it what its commands printed, behind rows
// nobody had opened. So the page is sent the log's end (its last turn or so), the lines before
// that a batch at a time as the person scrolls up to them, and what a call printed when its row
// is opened. Pure, and shared by the server part, which cuts the windows, and the page, which joins them.

/**
 * A run of a log's lines, by their places in the whole log, with what the page reads of the lines
 * before it without drawing them.
 */
export interface LogWindow {
  /** The place of the first of `events` in the whole log: 0 when nothing is before them. */
  from: number
  /** How many prompts the log holds before `from`: the turns before the window. */
  turns: number
  /**
   * Of the lines before `from`, the ones a page counts or reads and draws no row for: the session's
   * boundaries and ids, what each turn cost, its errors, each turn's end (without its text); what
   * the agent had loaded last; and, of the turn `from` cuts through, its prompt. Whatever else was before is asked for with {@link olderFrom}.
   */
  earlier: SessionEvent[]
  /**
   * The messages the person sent before `from`, oldest first: the page's jump list names every message of the
   * session from the start, also the ones whose rows are not read yet, and a click reads back to one (#2503).
   */
  sent: SentBefore[]
  events: SessionEvent[]
}

/** A message sent before a window: a prompt, or one the agent read between two steps. */
export interface SentBefore {
  /** The place of its line in the whole log. */
  at: number
  /** A prompt's turn: how many prompts the log holds up to it, this one too. None for a message read between two steps. */
  turn?: number
  text: string
  /** The images and the files it went with, by the names they were kept under. */
  images?: string[]
  files?: string[]
  /** When it was sent, and who sent it, as far as its line says. */
  sentAt?: string
  by?: By
  /** How the agent's last words before the next message start, up to {@link ANSWER_CHARS}; none while it said nothing. */
  answer?: string
}

/** What a jump list's card says of an answer at most: four lines of it. */
const ANSWER_CHARS = 300

/** What opens a stream of a session's events: where the window it replays starts. Its events follow. */
export type LogWindowStart = Omit<LogWindow, 'events'> & { kind: 'stream-window' }

/** A page is sent at least this many lines of a log's end: about two screens of a chat. */
const WINDOW_MIN = 120
/** A turn longer than this is cut: no page waits for a turn of a thousand steps to see its end. */
const WINDOW_MAX = 400
/** Fewer lines than this before a window are sent with it: no batch of their own. */
const WINDOW_REST = 40

/** A prompt's line: the start of a turn. */
export type PromptEvent = Extract<SessionEvent, { kind: 'driver' }> & { event: Extract<AgentEvent, { type: 'start' }> }

/** Whether a line is a prompt's: the start of a turn. */
export function isPrompt(e: SessionEvent | undefined): e is PromptEvent {
  return e?.kind === 'driver' && e.event.type === 'start'
}

/**
 * A prompt a batch may start at: not the one OpenAgent went on with after a usage limit stopped the agent. That
 * prompt goes on with the turn the limit stopped, and the page says the two in one line read off the rows before it
 * (the switch's notice: whose account hit which limit, whose it went on with), which a batch starting there leaves out.
 */
const opensBatch = (e: SessionEvent | undefined): boolean => isPrompt(e) && limitGoOn(e.event.prompt) === undefined
/** A place a turn can be cut at with no step parted from its run of steps: a message of the agent's own. */
const isSaid = (e: SessionEvent | undefined): boolean => e?.kind === 'driver' && e.event.type === 'text' && e.event.subagent === undefined

/**
 * Where the batch of lines before `before` starts: at a prompt (not OpenAgent's after a usage limit), so a batch is whole turns, with at
 * least {@link WINDOW_MIN} lines in it; a turn longer than {@link WINDOW_MAX} is cut at a message
 * of the agent's, or where that many lines end. With `before` the log's length, it is where the log's end, as a page opens on
 * it, starts.
 */
export function olderFrom(events: readonly SessionEvent[], before: number = events.length): number {
  const end = Math.max(0, Math.min(before, events.length))
  const want = end - WINDOW_MIN
  const floor = Math.max(0, end - WINDOW_MAX)
  if (want <= WINDOW_REST) return 0
  let from = want
  while (from > floor && !opensBatch(events[from])) from--
  if (!opensBatch(events[from])) {
    // A long turn: cut it at its last message in reach, else where the reach ends.
    from = want
    while (from > floor && !isSaid(events[from])) from--
  }
  return from <= WINDOW_REST ? 0 : from
}

/**
 * An event as a page is sent it: a call's output without what it printed, marked `held`. The page
 * asks for it when the call's row is opened ({@link callDetail}). The call itself is sent as it
 * is, with what it was given whole: the chat reads a turn's command lines with no row opened
 * (a module's message, whether the agent answered it in the module's own place), and the one
 * line a call's row shows is cut too short for that.
 */
export function withoutLongTexts(event: SessionEvent): SessionEvent {
  if (event.kind !== 'driver') return event
  const driven = event.event
  return driven.type === 'output' && driven.text !== '' ? { ...event, event: { ...driven, text: '', held: true } } : event
}

/** What a line before a window says that the page still reads: see {@link LogWindow.earlier}. `inTurn`: the line is of the turn the window cuts through. */
function readEarlier(event: SessionEvent, inTurn: boolean): SessionEvent | undefined {
  if (event.kind === 'session' || event.kind === 'agent-provider-session' || event.kind === 'usage' || event.kind === 'error') return event
  if (event.kind !== 'driver') return undefined
  const driven = event.event
  if (driven.type === 'error') return event
  if (driven.type === 'result') return driven.text === '' ? event : { ...event, event: { ...driven, text: '' } }
  return inTurn && driven.type === 'start' ? event : undefined
}

/** The messages sent before `before`, each with how the agent's last words before the next message start. */
function sentBefore(events: readonly SessionEvent[], before: number): SentBefore[] {
  const sent: SentBefore[] = []
  let turn = 0
  let last: SentBefore | undefined
  for (const [at, event] of events.entries()) {
    if (event.kind !== 'driver') continue
    const driven = event.event
    if (driven.type === 'start' || driven.type === 'steered') {
      if (driven.type === 'start') turn++
      // The messages after `before` are the window's own; the last one before it may still be answered in it.
      if (at >= before) break
      last = { at, ...(driven.type === 'start' ? { turn, text: driven.prompt } : { text: driven.text }), ...(driven.images !== undefined ? { images: driven.images } : {}), ...(driven.files !== undefined ? { files: driven.files } : {}), ...(event.at !== undefined ? { sentAt: event.at } : {}), ...byField(driven.by) }
      sent.push(last)
    } else if (last && driven.type === 'text' && driven.subagent === undefined && driven.text.trim() !== '') last.answer = driven.text.slice(0, ANSWER_CHARS)
  }
  return sent
}

/** The lines of a log from `from` on, as a page is sent them. */
export function windowOf(events: readonly SessionEvent[], from: number = olderFrom(events)): LogWindow {
  const start = Math.max(0, Math.min(Math.trunc(from) || 0, events.length))
  let turns = 0
  let turnAt = -1
  for (let at = 0; at < start; at++) {
    if (!isPrompt(events[at])) continue
    turns++
    turnAt = at
  }
  // A window that starts at a prompt cuts through no turn.
  const cut = isPrompt(events[start]) ? -1 : turnAt
  const loadedAt = events.slice(0, start).map(e => e.kind === 'driver' && e.event.type === 'loaded').lastIndexOf(true)
  const earlier: SessionEvent[] = []
  for (let at = 0; at < start; at++) {
    const read = at === loadedAt ? events[at] : readEarlier(events[at]!, cut >= 0 && at >= cut)
    if (read) earlier.push(read)
  }
  return { from: start, turns, earlier, sent: sentBefore(events, start), events: events.slice(start).map(withoutLongTexts) }
}

/** The batch of lines before `before`, as a page is sent it when its reader scrolls up to them: up to `upTo`, where the lines the page holds start. */
export function windowBefore(events: readonly SessionEvent[], before: number, upTo: number = before): LogWindow {
  const window = windowOf(events, olderFrom(events, before))
  const end = Math.max(before, Math.min(upTo, events.length))
  return { ...window, events: window.events.slice(0, Math.max(0, end - window.from)) }
}

/** A window that holds nothing: a session with no line, or none read yet. */
export const NO_WINDOW: LogWindow = { from: 0, turns: 0, earlier: [], sent: [], events: [] }

/**
 * `window` with the lines `other` holds before it: one log's lines by their places, so two windows
 * that meet or overlap are one. `window`'s own lines are kept as they are; a window that starts
 * no later, or that `other` does not reach, is given back as it is.
 */
export function reachingBack(window: LogWindow, other: LogWindow | null | undefined): LogWindow {
  if (!other || other.events.length === 0 || other.from >= window.from || other.from + other.events.length < window.from) return window
  return { from: other.from, turns: other.turns, earlier: other.earlier, sent: other.sent, events: [...other.events.slice(0, window.from - other.from), ...window.events] }
}

/** What a call printed: what a page holds back until the call's row is opened. */
export interface CallDetail {
  output?: string
}

/** What the call `id` of a log gave back; nothing of a call the log does not hold. */
export function callDetail(events: readonly SessionEvent[], id: string): CallDetail {
  const detail: CallDetail = {}
  for (const event of events) if (event.kind === 'driver' && event.event.type === 'output' && event.event.id === id) detail.output = event.event.text
  return detail
}
