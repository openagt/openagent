import { restartOf, isPrompt } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { formatElapsed } from '@openagt/ui/module/sessions'

// OpenAgent stopping a session to start again (#2452), as the chat shows it: a restart alone, a slim
// card saying OpenAgent is restarting and the session goes on by itself, then that it went on, and
// after how long. The prompt OpenAgent went on with is that card, and no row of its own. An update's
// stop is no row at all: the rail's Settings gear says the update (Rom's pick D2, `update-notice.ts`).

/** A stop OpenAgent made to restart, as its card says it. */
export interface RestartStop {
  /** OpenAgent is back, and the session went on. */
  wentOn: boolean
  /** How long the session stood paused, when the log says when it paused and when it went on. */
  pausedMs?: number
  /** What the agent was still running when it was stopped, ended with it. */
  cutOff: readonly string[]
}

/**
 * Each stop OpenAgent made to restart, by the row that shows it: the paused end, or the prompt it
 * went on with when the log has no paused end before it (the lines read start there). `said`: the
 * rows of no row of their own: the prompts shown by their stop's row, and an update's paused end
 * and the prompt it went on with. A session paused before its agent took its own prompt goes on with
 * that prompt, which is its own row: the stop went on there all the same.
 */
export function restartStops(events: readonly SessionEvent[]): { stops: Map<SessionEvent, RestartStop>; said: Set<SessionEvent> } {
  const stops = new Map<SessionEvent, RestartStop>()
  const said = new Set<SessionEvent>()
  let paused: SessionEvent | undefined
  for (const e of events) {
    if (e.kind === 'end' && e.paused) {
      paused = e
      if (e.by !== undefined && 'openagent' in e.by && e.by.openagent === 'update') said.add(e)
      else stops.set(e, { wentOn: false, cutOff: [] })
      continue
    }
    if (!isPrompt(e)) continue
    const restart = restartOf(e.event.prompt)
    if (restart?.updated) {
      said.add(e)
      if (paused !== undefined) {
        stops.delete(paused)
        said.add(paused)
      }
    } else {
      const pausedAt = paused?.at !== undefined ? Date.parse(paused.at) : Number.NaN
      const wentOnAt = e.at !== undefined ? Date.parse(e.at) : Number.NaN
      const pausedMs = wentOnAt - pausedAt
      const stop: RestartStop = { wentOn: true, ...(Number.isFinite(pausedMs) && pausedMs >= 0 ? { pausedMs } : {}), cutOff: restart?.cutOff ?? [] }
      if (paused !== undefined && stops.has(paused)) {
        stops.set(paused, stop)
        if (restart !== undefined) said.add(e)
      } else if (restart !== undefined) stops.set(e, stop)
    }
    paused = undefined
  }
  return { stops, said }
}

/** Whether `e` is the prompt OpenAgent went on with after it started again: its turn continues the one it stopped. */
export function wentOnFrom(e: SessionEvent | undefined): boolean {
  return isPrompt(e) && restartOf(e.event.prompt) !== undefined
}

/** The card's title: "Restarting OpenAgent" while it is away, "OpenAgent restarted" once the session went on. */
export function restartTitle(stop: RestartStop): string {
  return stop.wentOn ? 'OpenAgent restarted' : 'Restarting OpenAgent'
}

/** The card's grey line: the session is paused and goes on by itself, then how long it stood paused and that it went on. */
export function restartSaid(stop: RestartStop): string {
  if (!stop.wentOn) return 'The session is paused and will continue by itself.'
  return `The session was paused${stop.pausedMs !== undefined ? ` for ${formatElapsed(stop.pausedMs)}` : ''}, then continued by itself.`
}

/** The longest a command the restart ended is said in the hover of the card's grey line, and how many are named before the rest are counted. */
const ENDED_CHARS = 60
const ENDED_NAMED = 3

/**
 * What the restart ended, for the hover of the card's grey line: each command on one line, clipped, the first few by
 * name and the rest counted; nothing when it ended nothing.
 */
export function restartEnded(stop: RestartStop): string | undefined {
  if (stop.cutOff.length === 0) return undefined
  const named = stop.cutOff.slice(0, ENDED_NAMED).map(what => {
    const line = what.replace(/\s+/g, ' ').trim()
    return line.length > ENDED_CHARS ? `${line.slice(0, ENDED_CHARS - 1).trimEnd()}…` : line
  })
  const more = stop.cutOff.length - named.length
  return `The restart stopped: ${named.join('; ')}${more > 0 ? ` and ${more} more` : ''}.`
}
