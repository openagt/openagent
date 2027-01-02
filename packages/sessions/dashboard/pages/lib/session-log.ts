import type { ChoiceRequest, SessionEvent } from '../../../src/log/session-event.js'
import type { LogWindow } from '../../../src/log/log-window.js'
import { answeredQuestion, splitParts, type BackgroundTask, type DriverEvent, type KeptImage, type ToldPart } from '@openagt/agent-driver/browser'
import { byField, isPrompt, pendingChoices, type By } from '../../../src/browser.js'
import type { CallOutput, ToolStep } from './tool-calls.js'
import { attachmentsOf, messageWords } from './attachments.js'
import type { RailRow } from './prompt-rail.js'
import { isOwnMessage } from './sent-messages.js'
import { isAgentsOwn } from './subagents.js'
import { isOpenAgentsPrompt } from './row-words.js'
import { isStopAct, sentBy } from './who-acted.js'

// What the session's chat reads off the session's log, apart from how it draws it: which events are
// rows, how a run of the agent's steps folds into one, what its questions and turns came to, and
// what the agent waits on.

// The conversation text — the user's prompt and the agent's reply. Both are rendered as Markdown:
// the agent writes in Markdown, and a prompt may too.
export function messageText(e: SessionEvent): string | null {
  if (e.kind !== 'driver') return null
  // The prompt OpenAgent resumes a session with after it restarted, or after a usage limit, is its note, not the person's message (row-words.ts).
  if (e.event.type === 'start') return isOpenAgentsPrompt(e.event.prompt) ? null : e.event.prompt
  if (e.event.type === 'text') return e.event.text
  return null
}

/** Grouping key for a run of same-kind rows: the user's prompt stands apart from the agent's work. */
export function rowGroup(e: SessionEvent): string {
  if (e.kind === 'driver') return e.event.type === 'start' || e.event.type === 'steered' ? 'you' : 'agent'
  return e.kind
}

/** The images and files a message of the person's went with, by their names: a prompt's, or one's the agent read as it worked. */
export function attachmentsSent(e: SessionEvent): string[] | undefined {
  return e.kind === 'driver' && (e.event.type === 'start' || e.event.type === 'steered') ? attachmentsOf(e.event) : undefined
}

/** A message the person sent while the agent worked, as it landed between two of its steps: theirs, in the turn. */
export function steeredText(e: SessionEvent): string | undefined {
  return e.kind === 'driver' && e.event.type === 'steered' ? e.event.text : undefined
}

/**
 * Whether a row reports a failure, which reads in red (#1199). Two shapes say it: the agent (or
 * its transport) erroring mid-session, and the agent settling badly. A *stopped* session is neither, since
 * the user asked for that, and neither is a session *waiting* on the question it ended on (#1774): both
 * stay neutral rather than being coloured like a fault.
 */
export function isFailure(e: SessionEvent): boolean {
  if (e.kind === 'driver') return e.event.type === 'error'
  // An error the agent reported itself (#1500) is a failure like any other: the log already has
  // one red lane, and a second vocabulary for the same thing would only make both quieter.
  if (e.kind === 'error') return true
  return e.kind === 'end' && !e.ok && !e.stopped && !e.waiting && !e.paused
}

/**
 * The log in its turns, each opened by its prompt (#1170): what a session writes before its first
 * prompt is the first turn's, under it, so the log reads as "what I asked, then everything that
 * followed". A later turn stays where it happened. A message being sent is its turn's prompt
 * already, where its own line will stand: first in a session with no prompt yet, else last. `cut`: the
 * events are not the log from its first line (`EventList`'s `before`).
 */
export function inTurns(events: SessionEvent[], sent: SessionEvent | undefined, cut = false): SessionEvent[] {
  // Lines that start after the log's first are no session's opening: what stands before their first prompt is the end of the turn before it.
  const at = cut ? 0 : events.findIndex(isPrompt)
  if (at < 0) return sent === undefined ? events : [sent, ...events]
  const turns = at === 0 ? events : [events[at]!, ...events.slice(0, at), ...events.slice(at + 1)]
  return sent === undefined ? turns : [...turns, sent]
}

/** The one gate every question of a session's diary is to the chat. */
const SESSION_GATE = 'question'

/** The gate a question is to the chat: its own id, or, for a question of the session's diary (whose id is its line's time), the session's one gate. */
export function chatGate(choice: { id: string; at?: string | undefined }): string {
  return choice.id === choice.at ? SESSION_GATE : choice.id
}

/** A question's row: answered through its gate (`pick`), passed by with a message instead (`passed`), or still waiting for its answer. */
export type ChoiceRow = { choice: ChoiceRequest; pick?: string | readonly string[]; /** Picked by a headless session itself, not by a person. */ auto?: true; passed?: true }

/**
 * Fold the log's choice traffic: which gates are a ✓ card, and which lines are no row.
 *
 * Only the LAST firing of a gate id is special — `pendingChoices` replaces a re-fired gate in
 * place, so an earlier firing is history and keeps its text. An open gate (no resolution, no
 * `end` after it) is the question's card, asked in the flow. A resolved one collapses to the ✓ card, and the
 * `choice-resolved` line that told its story is hidden — the card says it better. One answered by
 * the prompt that resumed the agent is no row: that prompt is drawn as the question and its answer, and `asked`
 * has the question it answers, by the prompt. A gate closed by `end` without an answer (#1359: its audience is gone) stays text —
 * a control nobody reads must not look answerable. Earlier firings' "✓ chose" lines stay put:
 * they are the only record of a superseded decision.
 */
export function foldChoiceRows(events: SessionEvent[]): {
  rows: Map<SessionEvent, ChoiceRow>
  hidden: Set<SessionEvent>
  asked: Map<SessionEvent, ChoiceRequest>
} {
  const rows = new Map<SessionEvent, ChoiceRow>()
  const hidden = new Set<SessionEvent>()
  const lastFiring = new Map<string, { e: SessionEvent; at: number }>()
  const lastResolved = new Map<string, { e: Extract<SessionEvent, { kind: 'choice-resolved' }>; at: number }>()
  events.forEach((e, at) => {
    if (e.kind === 'choice') lastFiring.set(chatGate(e), { e, at })
    else if (e.kind === 'choice-resolved') lastResolved.set(e.id, { e, at })
  })
  // A question answered in its card: every firing of it, not only the last. A session's questions are
  // one gate here, so an earlier question is an earlier firing.
  const answered = new Set(events.flatMap(e => (isPrompt(e) ? [answeredQuestion(e.event.prompt)?.question] : [])))
  const asked = new Map<SessionEvent, ChoiceRequest>()
  const askedLast = new Map<string, ChoiceRequest>()
  for (const e of events) {
    if (e.kind === 'choice') {
      const { kind: _kind, ...choice } = e as { kind: 'choice' } & ChoiceRequest
      askedLast.set(e.title, choice)
      if (answered.has(e.title)) hidden.add(e)
    } else if (isPrompt(e)) {
      const choice = askedLast.get(answeredQuestion(e.event.prompt)?.question ?? '')
      if (choice) asked.set(e, choice)
    }
  }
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
      rows.set(firing.e, { choice, pick: resolved.e.picked, ...(resolved.e.by === 'auto' ? { auto: true as const } : {}) })
      hidden.add(resolved.e)
    } else if (events.slice(firing.at + 1).some(isPrompt)) {
      // Not answered in its card: the person wrote a message instead.
      rows.set(firing.e, { choice, passed: true })
    }
  }
  return { rows, hidden, asked }
}

/**
 * The message a question may yet follow: a turn's last message, while the turn has not ended, with
 * nothing after it but what counts or times the turn. The session says the question its block asks only
 * once the agent's process is done, about a second later; till then its block is left out as it is
 * once the question came. A turn that ended without one shows its block as written: nothing came of it.
 */
export function replyBeforeEnd(events: readonly SessionEvent[]): SessionEvent | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (e.kind === 'choice' || e.kind === 'end' || isPrompt(e)) return undefined
    if (e.kind !== 'driver' || ('subagent' in e.event && e.event.subagent !== undefined)) continue
    if (e.event.type === 'action') return undefined
    // A message with no words (an agent provider may end a turn with one) is not the turn's last word.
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
export function quietEnds(events: readonly SessionEvent[]): Set<SessionEvent> {
  return new Set(events.filter(e => e.kind === 'end' && (e.ok || e.waiting)))
}

/**
 * The replies a question follows: the agent's last message before each question it stopped on.
 * It is what the question is about (a plan to approve), so it is shown whole, not folded.
 */
export function askedReplies(events: readonly SessionEvent[]): Set<SessionEvent> {
  const asked = new Set<SessionEvent>()
  let reply: SessionEvent | undefined
  for (const e of events) {
    if (isPrompt(e)) reply = undefined
    else if (e.kind === 'driver' && e.event.type === 'text') reply = e
    else if (e.kind === 'choice' && reply) asked.add(reply)
  }
  return asked
}

/** The images the session's log kept with an agent's message. */
export function replyImages(e: SessionEvent): KeptImage[] | undefined {
  return e.kind === 'driver' && e.event.type === 'text' ? e.event.images : undefined
}

/** The background tasks that are the agent's subagents, by their ids: a subagent's own row says it. */
function subagentTasks(events: readonly SessionEvent[]): Set<string> {
  return new Set(events.flatMap(one => (one.kind === 'driver' && one.event.type === 'subagent' && one.event.task !== undefined ? [one.event.task] : [])))
}

/**
 * What the agent waits on in the background in the turn going on: the set its driver said as the
 * agent went idle, until it said none, the agent awake again. Nothing once a new prompt begins.
 * A subagent is in that set too, as a task of its own: its row says it, so it is left out here.
 */
export function backgroundWait(events: readonly SessionEvent[]): BackgroundTask[] | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (isPrompt(e)) return undefined
    if (e.kind === 'driver' && e.event.type === 'background') {
      const subagents = subagentTasks(events)
      const tasks = e.event.tasks.filter(task => !subagents.has(task.id))
      return tasks.length > 0 ? tasks : undefined
    }
  }
  return undefined
}

/**
 * Since when the agent's turn is over and it waits, idle, on commands in the background (ISO 8601):
 * the first of the sets its driver said as it went idle and since, until it woke, its subagents
 * aside (they are its work). Nothing while it works, or with no time said.
 */
export function backgroundSince(events: readonly SessionEvent[]): string | undefined {
  const subagents = subagentTasks(events)
  let since: string | undefined
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (isPrompt(e)) break
    if (e.kind !== 'driver' || e.event.type !== 'background') continue
    if (!e.event.tasks.some(task => !subagents.has(task.id))) break
    since = e.at
  }
  return since
}

/**
 * How many of the commands the agent ran in the background in the turn going on have finished (they ended, or their ■
 * stopped them) while it waits on the others, or on none: the ones the driver listed as the agent waited, and lists no
 * more. None once the agent is awake again: the set is said only while it waits.
 */
export function backgroundFinished(events: readonly SessionEvent[]): number {
  const seen = new Set<string>()
  let last: Set<string> | undefined
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (isPrompt(e)) break
    if (e.kind !== 'driver' || e.event.type !== 'background') continue
    const ids = e.event.tasks.map(task => task.id)
    if (last === undefined) {
      // The agent woke after it: what it waits on is not known.
      if (ids.length === 0 && events.slice(at + 1).some(after => after.kind === 'driver' && !['notice', 'background', 'queued', 'unqueued', 'loaded'].includes(after.event.type))) return 0
      last = new Set(ids)
    }
    for (const id of ids) seen.add(id)
  }
  const subagents = subagentTasks(events)
  return [...seen].filter(id => !last?.has(id) && !subagents.has(id)).length
}

/** A tool call or a thought of the agent provider: a step between two of its messages. */
function stepOf(e: SessionEvent): ToolStep | undefined {
  if (e.kind !== 'driver') return undefined
  return e.event.type === 'thought' || e.event.type === 'action' ? { ...e.event, ...(e.at !== undefined ? { at: e.at } : {}) } : undefined
}

/** What a tool call gave back: no row and no step of its own, a part of its call. */
function outputOf(e: SessionEvent): (CallOutput & { id: string }) | undefined {
  return e.kind === 'driver' && e.event.type === 'output' ? e.event : undefined
}

/**
 * The calls of the agent's newest message that have given nothing back yet, in their order. Claude
 * Code runs a message's calls one after the other (only read-only ones together): the first is the
 * one going on, the others wait their turn, and none of them is done. A call with no id cannot be
 * paired with what it gave back: it is going on only while it is the last event. A call that `parts`
 * the steps (a subagent's) ends the message's calls: its own row says it.
 */
function unanswered(events: readonly SessionEvent[], parts: (e: SessionEvent) => boolean): SessionEvent[] {
  let end = events.length
  while (end > 0 && outputOf(events[end - 1]!) !== undefined) end--
  let start = end
  while (start > 0 && stepOf(events[start - 1]!)?.type === 'action' && !parts(events[start - 1]!)) start--
  const answered = new Set(events.slice(end).map(e => outputOf(e)!.id))
  return events.slice(start, end).filter((e, at) => {
    const id = (stepOf(e) as Extract<ToolStep, { type: 'action' }>).id
    return id !== undefined ? !answered.has(id) : start + at === events.length - 1
  })
}

/**
 * Fold each run of the agent's steps (tool calls and thoughts with no other row between them)
 * into its first row, which stands for the whole run. A run with no call in it, thoughts alone,
 * is no row at all: the chat has no thinking row. What a call gave back (its `output` event, by
 * the call's id) is put on its call, wherever the call is. While the agent works (`live`), a
 * thought that is the last event is the step going on now (`current`), and so is the first call of
 * the agent's newest message that has given nothing back yet (`unanswered`): it is not in its run
 * yet, the chat's last line says it, and the calls waiting behind it are in no run either, as they
 * have not been made. For a person who asked to see what the agent thought (`thoughts`), a
 * thought is a step of its run, where it was thought, as T3 Code has them, and a run of thoughts
 * alone is a row. An event that `parts` the steps (the call that started a subagent, whose own row
 * stands there) ends the run before it and is no row: the steps after it are a run of their own.
 */
export function foldSteps(
  events: readonly SessionEvent[],
  live = false,
  thoughts = false,
  parts: (e: SessionEvent) => boolean = () => false,
): { rows: SessionEvent[]; steps: Map<SessionEvent, ToolStep[]>; current?: ToolStep } {
  const last = events[events.length - 1]
  if (live && last !== undefined && stepOf(last)?.type === 'thought') return { ...foldSteps(events.slice(0, -1), false, thoughts, parts), current: stepOf(last)! }
  const waiting = live ? unanswered(events, parts) : []
  if (waiting.length > 0) return { ...foldSteps(events.filter(e => !waiting.includes(e)), false, thoughts, parts), current: stepOf(waiting[0]!)! }
  const rows: SessionEvent[] = []
  const steps = new Map<SessionEvent, ToolStep[]>()
  let run: { head: SessionEvent; steps: ToolStep[] } | undefined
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
    if (parts(e)) {
      close()
      continue
    }
    const output = outputOf(e)
    if (output) {
      const call = calls.get(output.id)
      if (call) call.output = { text: output.text, ...(output.held ? { held: true } : {}), ...(output.failed ? { failed: true } : {}), ...(output.exitCode !== undefined ? { exitCode: output.exitCode } : {}), ...(output.changed ? { changed: output.changed } : {}), ...(output.images ? { images: output.images } : {}), ...(e.at !== undefined ? { at: e.at } : {}) }
      continue
    }
    // A call the person's stop cut short did not fail: it was stopped, and says so.
    if (e.kind === 'end' && e.stopped && inCall?.output?.failed) {
      const { failed: _failed, exitCode: _exitCode, ...kept } = inCall.output
      inCall.output = { ...kept, stopped: true }
    }
    const step = stepOf(e)
    if (step?.type === 'action' && step.id !== undefined) calls.set(step.id, step)
    if (step?.type === 'action') inCall = step
    else if (step !== undefined || isPrompt(e) || e.kind === 'end' || (e.kind === 'driver' && e.event.type === 'text')) inCall = undefined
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
 * Whether an event is a row at all. The agent's session id is plumbing, not conversation: the
 * session's menu reads it from the events. A turn's end and what the session has spent are not rows
 * either: the session's details count the turns and total the spend. A usage reading is worth a row
 * only when the usage limit is almost reached or reached; the agent reports it after every turn,
 * "allowed" included. The name the session was given is not a row: it is the name, written where
 * a name goes — the top bar and the rail — and a line announcing it read as a step the agent took.
 * A message queued for after the turn is in the bar over the box until it is sent (`QueuedBar.tsx`).
 */
export function shownAsRow(e: SessionEvent): boolean {
  if (e.kind === 'agent-provider-session' || e.kind === 'usage' || e.kind === 'title' || isStopAct(e)) return false
  if (e.kind === 'driver' && (e.event.type === 'result' || e.event.type === 'tokens' || e.event.type === 'thinking' || e.event.type === 'background' || e.event.type === 'queued' || e.event.type === 'unqueued' || e.event.type === 'loaded')) return false
  if (e.kind === 'driver' && e.event.type === 'rate-limit') return e.event.limit.status !== 'allowed'
  return true
}

/**
 * The usage readings worth a row: the ones that say a change, a window running low or used up where the reading before
 * said otherwise. The agent reports one after almost every step, and said as a row each time, "The weekly usage limit is
 * almost reached" stood between the steps of a turn 53 times in one session. The figure as it stands is the Activity
 * panel's ({@link usageLimitNow}).
 */
export function usageLimitChanges(events: readonly SessionEvent[]): Set<SessionEvent> {
  const shown = new Set<SessionEvent>()
  let last: string | undefined
  for (const e of events) {
    if (e.kind !== 'driver' || e.event.type !== 'rate-limit') continue
    const state = `${e.event.limit.status} ${e.event.limit.window}`
    if (state !== last && e.event.limit.status !== 'allowed') shown.add(e)
    last = state
  }
  return shown
}

/** The usage limit as the newest reading says it, for the Activity panel: the window it reports on, how full, when it resets; none before a reading. */
export function usageLimitNow(events: readonly SessionEvent[]): { window: string; status: string; percentUsed?: number; resetsAt: number } | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (e.kind !== 'driver' || e.event.type !== 'rate-limit') continue
    const { limit } = e.event
    const own = limit.windows?.find(window => window.window === limit.window)
    return { window: limit.window, status: limit.status, ...(own?.percentUsed !== undefined ? { percentUsed: own.percentUsed } : {}), resetsAt: limit.resetsAt }
  }
  return undefined
}

/**
 * The Stop pressed on the turn going on: the log says it the moment it is pressed, before the
 * agent has heard it, for everyone who has the session open. Who pressed it, when the log says.
 */
export function stopPressed(events: readonly SessionEvent[]): { by?: By } | undefined {
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (isPrompt(e) || e.kind === 'end') return undefined
    if (e.kind === 'act' && isStopAct(e)) return e.by !== undefined ? { by: e.by } : {}
  }
  return undefined
}

/**
 * Where the turn going on stands after the agent's turn ended (its `result`) while subagents of its own still work in
 * the background: it waits (`idle`), with no moving row, until a subagent's message wakes it (`wokeAt`), and the line
 * under its prompt counts again from then. A new prompt starts a turn of its own, counted from that prompt.
 */
export function turnWake(events: readonly SessionEvent[]): { idle: boolean; wokeAt?: string } {
  let overAt = -1
  let wokeAt: string | undefined
  events.forEach((e, at) => {
    if (e.kind !== 'driver') return
    if (e.event.type === 'result') {
      overAt = at
      wokeAt = undefined
    } else if (isPrompt(e)) {
      overAt = -1
      wokeAt = undefined
    } else if (overAt >= 0 && wokeAt === undefined && isAgentsOwn(e)) wokeAt = e.at
  })
  const idle = overAt >= 0 && wokeAt === undefined && overAt > events.findIndex(isPrompt) && !events.slice(overAt + 1).some(isPrompt)
  return { idle, ...(wokeAt !== undefined ? { wokeAt } : {}) }
}

/**
 * The last row of each turn the agent finished, with what its footer copies: everything the agent said since the
 * person's last message (`textOf` a row), its messages one paragraph apart, as Claude Code on the web's copy takes
 * them; a turn that said nothing but a question (`choiceOf` a row), the question. Claude Code puts the pair under the
 * question the turn ended on too, open or answered, shown while the pointer is on the turn. An answer to the agent's
 * question goes on the same turn, as it does there. The last turn has none until it has `ended` on the page: the
 * agent has not finished saying it.
 */
export function replyFooters(rows: readonly SessionEvent[], textOf: (e: SessionEvent) => string | null, choiceOf: (e: SessionEvent) => ChoiceRow | undefined, ended: boolean): Map<SessionEvent, string> {
  const footers = new Map<SessionEvent, string>()
  // The turn's last row so far, and its question's title for a turn that said nothing else. Its words are joined once,
  // as the turn ends: joined at each message, a turn of thousands of them took the page seconds (#2990).
  let last: { row: SessionEvent; title?: string } | undefined
  let turnWords: string[] = []
  const footer = (): void => {
    if (last) footers.set(last.row, turnWords.length > 0 ? turnWords.join('\n\n') : (last.title ?? ''))
  }
  for (const e of rows) {
    const message = textOf(e)
    const choiceRow = choiceOf(e)
    if (isPrompt(e)) {
      if (message !== null && answeredQuestion(message)) continue
      footer()
      last = undefined
      turnWords = []
    } else if (message !== null) {
      turnWords.push(message)
      last = { row: e }
    } else if (choiceRow) last = { row: e, title: choiceRow.choice.title }
  }
  if (ended) footer()
  return footers
}

/**
 * The jump list's rows (#2503): each message the person sent, with the agent's last words of its turn; first the ones
 * before the lines the chat holds (`before`), known by the ids their rows will have once they are read, then the
 * chat's `rows`, by their ids (`idOf`).
 */
export function railRows(before: LogWindow['sent'], rows: readonly SessionEvent[], textOf: (e: SessionEvent) => string | null, idOf: (e: SessionEvent) => string): RailRow[] {
  return [
    ...before.flatMap((one): RailRow[] => {
      const own = isOwnMessage(one.text, one.turn !== undefined)
      const answered: RailRow[] = one.answer !== undefined ? [{ said: one.answer }] : []
      return own ? [{ id: one.turn !== undefined ? `turn:${one.turn}` : String(one.at), sent: messageWords(one.text, attachmentsOf(one)), ...(one.sentAt !== undefined ? { sentAt: one.sentAt } : {}), ...byField(one.by), unread: one.at }, ...answered] : answered
    }),
    ...rows.map((e): RailRow => {
      const steered = steeredText(e)
      const message = steered ?? textOf(e)
      if (message === null) return null
      const own = (isPrompt(e) || steered !== undefined) && isOwnMessage(message, steered === undefined)
      return own ? { id: idOf(e), sent: messageWords(message, attachmentsSent(e)), ...(e.at !== undefined ? { sentAt: e.at } : {}), ...byField(sentBy(e)) } : isPrompt(e) ? null : { said: message }
    }),
  ]
}
