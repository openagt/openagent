import type { RunEvent } from '../../../src/log/run-event.js'
import { STOPPED_ACT } from '../../../src/stopped.js'
import type { By } from '@openagt/agent-driver/browser'
import { isPrompt } from '../../../src/log/log-window.js'

// Who acted on a session, as its chat says it: a Stop's bubble names who pressed it, and when. A Stop
// is written in the log as an `act` before the end the run's process writes once its agent heard it:
// the bubble is that end's.

/** Who sent a message: its `start` or `steered` says, on a machine shared by a team. */
export function sentBy(e: RunEvent): By | undefined {
  return e.kind === 'driver' && (e.event.type === 'start' || e.event.type === 'steered') ? e.event.by : undefined
}

/** Whether a row is a Stop's `act`: the bubble where the agent stopped says it, not a row of its own. */
export function isStopAct(e: RunEvent): boolean {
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
export function whoActed(events: readonly RunEvent[], whole = true): { stops: Map<RunEvent, Stop>; scheduled: RunEvent | undefined } {
  const stops = new Map<RunEvent, Stop>()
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
export function fromScheduler(e: RunEvent): boolean {
  const by = sentBy(e)
  return by !== undefined && 'openagent' in by && by.openagent === 'scheduler'
}
