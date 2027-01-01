import type { SessionEvent } from '../../../src/log/session-event.js'
import { STOPPED_ACT, isPrompt, type By } from '../../../src/browser.js'

// Who acted on a session, as its chat says it: a Stop's bubble names who pressed it, and when. A Stop
// is written in the log as an `act` before the end the session's process writes once its agent heard it:
// the bubble is that end's.

/** Who sent a message: its `start` or `steered` says, on a computer shared by a team. */
export function sentBy(e: SessionEvent): By | undefined {
  return e.kind === 'driver' && (e.event.type === 'start' || e.event.type === 'steered') ? e.event.by : undefined
}

/** Whether a row is a Stop's `act`: the bubble where the agent stopped says it, not a row of its own. */
export function isStopAct(e: SessionEvent): boolean {
  return e.kind === 'act' && e.act === STOPPED_ACT
}

/** A Stop as the log has it: who pressed it, when its log says, and when. */
export interface Stop {
  by?: By
  at?: string
}

/**
 * The Stop of each stopped end of the log, the one written in its turn, each by the event its row
 * is; and the message the scheduler started the session with, when the log has its start (`whole`).
 */
export function whoActed(events: readonly SessionEvent[], whole = true): { stops: Map<SessionEvent, Stop>; scheduled: SessionEvent | undefined } {
  const stops = new Map<SessionEvent, Stop>()
  const first = whole ? events.find(isPrompt) : undefined
  const scheduled = first !== undefined && fromScheduler(first) ? first : undefined
  let stop: Stop | undefined
  for (const e of events) {
    if (e.kind === 'act' && e.act === STOPPED_ACT) stop = { ...(e.by !== undefined ? { by: e.by } : {}), ...(e.at !== undefined ? { at: e.at } : {}) }
    else if (e.kind === 'end') {
      if (e.stopped && stop !== undefined) stops.set(e, stop)
      stop = undefined
    } else if (isPrompt(e)) stop = undefined
  }
  return { stops, scheduled }
}

/** Whether a message is OpenAgent's scheduler's. */
export function fromScheduler(e: SessionEvent): boolean {
  const by = sentBy(e)
  return by !== undefined && 'openagent' in by && by.openagent === 'scheduler'
}
