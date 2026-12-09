import { restartOf, type RunEvent } from '@openagt/hooks'
import { isPrompt } from '../../src/client.js'

// OpenAgent stopping a session to start again (#2452), for an update or a restart alone, as the chat
// shows it: the rule of a person's Stop, and one line under it saying the session goes on by itself,
// then that it went on. The prompt OpenAgent went on with is that line, and no row of its own.

/** A stop OpenAgent made to start again, as its row says it. */
export interface RestartStop {
  /** An update was why. */
  updated: boolean
  /** OpenAgent is back, and the session went on. */
  wentOn: boolean
  /** What the agent was still running when it was stopped, ended with it. */
  cutOff: readonly string[]
}

/**
 * Each stop OpenAgent made to start again, by the row that shows it: the paused end, or the prompt it
 * went on with when the log has no paused end before it (the lines read start there). `said`: the
 * prompts shown by their stop's row, which have no row of their own.
 */
export function restartStops(events: readonly RunEvent[]): { stops: Map<RunEvent, RestartStop>; said: Set<RunEvent> } {
  const stops = new Map<RunEvent, RestartStop>()
  const said = new Set<RunEvent>()
  let paused: RunEvent | undefined
  for (const e of events) {
    if (e.kind === 'end' && e.paused) {
      paused = e
      stops.set(e, { updated: e.by !== undefined && 'openagent' in e.by && e.by.openagent === 'update', wentOn: false, cutOff: [] })
      continue
    }
    if (!isPrompt(e)) continue
    const restart = restartOf(e.event.prompt)
    if (restart !== undefined) {
      const stop = { updated: restart.updated, wentOn: true, cutOff: restart.cutOff }
      if (paused !== undefined) {
        stops.set(paused, stop)
        said.add(e)
      } else stops.set(e, stop)
    }
    paused = undefined
  }
  return { stops, said }
}

/** Whether `e` is the prompt OpenAgent went on with after it started again: its turn continues the one it stopped. */
export function wentOnFrom(e: RunEvent | undefined): boolean {
  return isPrompt(e) && restartOf(e.event.prompt) !== undefined
}

/** The line under the stop's rule: OpenAgent is updating or restarting, or did, and the session goes on by itself. */
export function restartLine(stop: RestartStop): string {
  if (stop.wentOn) return `OpenAgent ${stop.updated ? 'updated' : 'restarted'}, and the session went on by itself`
  return `OpenAgent is ${stop.updated ? 'updating' : 'restarting'}: the session goes on by itself`
}

/** The longest a command the restart ended is said in the line's hover, and how many are named before the rest are counted. */
const ENDED_CHARS = 60
const ENDED_NAMED = 3

/**
 * What the restart ended, for the line's hover: each command on one line, clipped, the first few by
 * name and the rest counted; nothing when it ended nothing.
 */
export function restartEnded(stop: RestartStop): string | undefined {
  if (stop.cutOff.length === 0) return undefined
  const named = stop.cutOff.slice(0, ENDED_NAMED).map(what => {
    const line = what.replace(/\s+/g, ' ').trim()
    return line.length > ENDED_CHARS ? `${line.slice(0, ENDED_CHARS - 1).trimEnd()}…` : line
  })
  const more = stop.cutOff.length - named.length
  return `It ended ${named.join('; ')}${more > 0 ? ` and ${more} more` : ''}.`
}
