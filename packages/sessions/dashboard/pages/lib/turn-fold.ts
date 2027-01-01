// A finished turn in the chat is one line and its answer, as T3 Code folds one: "Worked for
// 12m 40s", then what the agent said last. The steps it took and what it wrote on the way are
// behind that line, one click away. A turn still going on, one that failed, one the person
// stopped, and one that said nothing at its end are shown whole: what a stopped one said last is
// no answer, and the step it was stopped in is what the person looks for.
//
// A turn the agent ended and was woken in again (a command it left in the background finished, a
// subagent sent its message) is a part for each time it worked, as T3 Code has them: each part
// folds on its own, under a line of its own, so what it said before it waited stays where it was said.
// A message the person sent while it worked parts the turn too: what came before it is behind the
// line above the message, with no answer left out (it had not answered yet), and what came after
// is behind a line of its own, "Continued for 1m 20s".
//
// A part whose answer went somewhere else than the chat (a module's message, answered in the
// module's own place: a comment on a design, in its thread) has what the agent said last behind
// its line too: the message's own row shows the answer, and the chat does not say it twice.

import type { SessionEvent } from '../../../src/log/session-event.js'
import { isPrompt } from '../../../src/browser.js'

/** What the chat knows of a row, for folding its turn. */
export interface FoldRow {
  /** The prompt that opens a turn. */
  boundary: boolean
  /** Which part of its turn the row is in: 0 until the turn first ended or was steered, one more after each. */
  part: number
  /** A message the person sent while the agent worked: the first row of the part it opens. */
  steer: boolean
  /** The agent's own words: a reply of the turn. */
  reply: boolean
  /** A run of the agent's steps. */
  steps: boolean
  /** A reply the fold never hides: the one a question follows, the one the person answered with a message. */
  kept: boolean
  /** The row reports a failure, or is of a part the person stopped: its part did not finish. */
  failure: boolean
  /** A reply that says again what was answered somewhere else (`chat.message`'s `answered`): as its part's last one, it is behind the line too. */
  aside?: boolean
}

/** One folded part of a turn: `hidden` are the rows behind its line. */
export interface TurnFold<Row> {
  /** The turn's prompt; `undefined` for the rows before the first prompt shown. */
  prompt: Row | undefined
  /** Which part of the turn. The first one's line stands under the prompt, a later one's before `first`. */
  part: number
  /** The part began at a message the person sent while the agent worked. */
  continued: boolean
  /** The part's first row after that message, if any: where a later part's line stands. */
  first: Row
  /** The part's last row. */
  last: Row
  /** The part's answer went somewhere else than the chat: its last words are behind the line with the rest. */
  aside: boolean
  hidden: Set<Row>
}

/** The folds of the chat's rows, in their order. `open`: the part of the last turn that still goes on, shown whole. */
export function turnFolds<Row>(rows: readonly Row[], says: (row: Row) => FoldRow, open: number | undefined): TurnFold<Row>[] {
  const folds: TurnFold<Row>[] = []
  const turns: { prompt: Row | undefined; rows: Row[] }[] = [{ prompt: undefined, rows: [] }]
  for (const row of rows) {
    if (says(row).boundary) turns.push({ prompt: row, rows: [] })
    else turns[turns.length - 1]!.rows.push(row)
  }
  turns.forEach((turn, at) => {
    const parts = new Map<number, (FoldRow & { row: Row })[]>()
    for (const row of turn.rows) {
      const said = { row, ...says(row) }
      parts.set(said.part, [...(parts.get(said.part) ?? []), said])
    }
    for (const [part, all] of parts) {
      if (open !== undefined && at === turns.length - 1 && part >= open) continue
      const continued = all[0]!.steer
      const said = continued ? all.slice(1) : all
      if (said.length === 0 || said.some(row => row.failure)) continue
      // A part a message cut short has no answer: all it said is behind its line.
      const cut = parts.get(part + 1)?.[0]?.steer === true
      const answer = cut ? undefined : [...said].reverse().find(row => row.reply)
      if (answer === undefined && !cut) continue
      const aside = answer?.aside === true && !answer.kept
      const hidden = said.filter(row => row.steps || (row.reply && (row !== answer || aside) && !row.kept)).map(row => row.row)
      if (hidden.length === 0) continue
      folds.push({ prompt: turn.prompt, part, continued, first: said[0]!.row, last: (answer ?? said.at(-1)!).row, aside, hidden: new Set(hidden) })
    }
  })
  return folds
}

const isEnd = (e: SessionEvent): boolean => e.kind === 'driver' && e.event.type === 'result'
const isSteer = (e: SessionEvent): boolean => e.kind === 'driver' && e.event.type === 'steered'

/** Which part of its turn each event is in, and the part the log's last turn is in now (`live`). */
export function turnParts(events: readonly SessionEvent[]): { partOf: Map<SessionEvent, number>; live: number } {
  const partOf = new Map<SessionEvent, number>()
  let part = 0
  for (const e of events) {
    if (isPrompt(e)) part = 0
    if (isSteer(e)) part += 1
    partOf.set(e, part)
    if (isEnd(e)) part += 1
  }
  return { partOf, live: part }
}

/** The agent doing something: what tells a part it was woken for from the spend counted after its end. */
const isWork = (e: SessionEvent): boolean => e.kind === 'driver' && (e.event.type === 'text' || e.event.type === 'action' || e.event.type === 'thought')

/** The events of the parts the person, or OpenAgent to start again, stopped: every event since the prompt, the steer or the end before the stop. */
export function stoppedWork(events: readonly SessionEvent[]): Set<SessionEvent> {
  const stopped = new Set<SessionEvent>()
  let part: SessionEvent[] = []
  let ended: SessionEvent[] = []
  for (const e of events) {
    if (e.kind === 'end') {
      // The turn's own end (`result`) comes before the session's: the part it closed is the one stopped.
      // OpenAgent's own stop, to start again, is the person's Stop's: the part it cut is shown whole too.
      if (e.stopped || e.paused) for (const of of part.some(isWork) ? part : [...ended, ...part]) stopped.add(of)
      continue
    }
    if (isPrompt(e) || isSteer(e)) {
      part = []
      ended = []
    }
    part.push(e)
    if (isEnd(e)) {
      ended = part
      part = []
    }
  }
  return stopped
}

/**
 * How long the agent worked in each part of each turn, by the turn's prompt (`undefined`: the
 * events before the first prompt): from the prompt, or from when it was woken, to the part's end.
 * The time it stood idle between two parts is no one's work.
 */
export function turnWork(events: readonly SessionEvent[]): Map<SessionEvent | undefined, number[]> {
  const work = new Map<SessionEvent | undefined, number[]>()
  let prompt: SessionEvent | undefined
  let part = 0
  let from: number | undefined
  let last: number | undefined
  const close = (): void => {
    if (from !== undefined && last !== undefined && last > from) {
      const parts = work.get(prompt) ?? []
      parts[part] = last - from
      work.set(prompt, parts)
    }
    from = undefined
    last = undefined
  }
  for (const e of events) {
    const at = e.at === undefined ? undefined : Date.parse(e.at)
    if (isPrompt(e)) {
      close()
      prompt = e
      part = 0
      from = at
      continue
    }
    if (at === undefined || Number.isNaN(at) || e.kind !== 'driver') continue
    if (isSteer(e)) {
      last = at
      close()
      part += 1
    }
    from ??= at
    last = at
    if (isEnd(e)) {
      close()
      part += 1
    }
  }
  close()
  return work
}

/** The events that tell nothing of whether the agent is still at its turn: bookkeeping beside it. */
const ASIDE = new Set(['tokens', 'context', 'thinking', 'rate-limit', 'model', 'account', 'session', 'notice', 'queued', 'unqueued', 'loaded'])

/**
 * Whether the log's last turn has ended, by the log itself: the last thing the agent did after its
 * prompt is settling its turn (`result`), or the session's end. Until then the turn is shown whole,
 * whatever else says the agent stopped (a list of sessions read late, a message on its way that the session already took).
 */
export function lastTurnEnded(events: readonly SessionEvent[]): boolean {
  for (let at = events.length - 1; at >= 0; at--) {
    const e = events[at]!
    if (e.kind === 'end') return true
    if (e.kind !== 'driver') continue
    if (e.event.type === 'result') return true
    if (ASIDE.has(e.event.type)) continue
    // The prompt with nothing after it, a line, a call, a wait on work in the background: the turn goes on.
    return false
  }
  return false
}
