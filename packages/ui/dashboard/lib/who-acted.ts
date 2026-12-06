import { STOPPED_ACT, type By, type RunEvent } from '@openagt/hooks'

// Who acted on a session, as its chat says it: a Stop's rule names who pressed it, and the
// message that went on after it names who resumed it. A Stop is written in the log as an `act`
// before the end the run's process writes once its agent heard it: the rule is that end's.

/** Who sent a message: its `start` or `steered` says, on a machine shared by a team. */
export function sentBy(e: RunEvent): By | undefined {
  return e.kind === 'driver' && (e.event.type === 'start' || e.event.type === 'steered') ? e.event.by : undefined
}

/** Whether a row is a Stop's `act`: the stop's rule says it, not a row of its own. */
export function isStopAct(e: RunEvent): boolean {
  return e.kind === 'act' && e.act === STOPPED_ACT
}

/**
 * Who stopped each stopped end of the log, by the Stop written in its turn; and who resumed the
 * session, by the message that went on after a stopped or paused end: each by the event its row is.
 */
export function whoActed(events: readonly RunEvent[]): { stoppedBy: Map<RunEvent, By>; resumedBy: Map<RunEvent, By> } {
  const stoppedBy = new Map<RunEvent, By>()
  const resumedBy = new Map<RunEvent, By>()
  let stop: By | undefined
  let ended: RunEvent | undefined
  for (const e of events) {
    if (e.kind === 'act' && e.act === STOPPED_ACT) stop = e.by
    else if (e.kind === 'end') {
      if (e.stopped && stop !== undefined) stoppedBy.set(e, stop)
      ended = e
      stop = undefined
    } else if (e.kind === 'driver' && e.event.type === 'start') {
      const by = e.event.by
      if (by !== undefined && ended?.kind === 'end' && (ended.stopped || ended.paused)) resumedBy.set(e, by)
      ended = undefined
      stop = undefined
    }
  }
  return { stoppedBy, resumedBy }
}
