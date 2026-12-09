import { restartOf, type By, type RunEvent, type UpdatedCommits } from '@openagt/hooks'
import { isPrompt } from '../../src/client.js'
import { formatElapsed } from './format-date.js'

// OpenAgent stopping a session to start again (#2452), for an update or a restart alone, as the chat
// shows it: a slim card saying OpenAgent is updating and the session goes on by itself, then that it
// went on, and after how long. The prompt OpenAgent went on with is that card, and no row of its own.

/** A stop OpenAgent made to start again, as its card says it. */
export interface RestartStop {
  /** An update was why. */
  updated: boolean
  /** The commits the update went from and to, as far as the log says them: "What changed" lists what is between. */
  commits: UpdatedCommits
  /** OpenAgent is back, and the session went on. */
  wentOn: boolean
  /** How long the session stood paused, when the log says when it paused and when it went on. */
  pausedMs?: number
  /** What the agent was still running when it was stopped, ended with it. */
  cutOff: readonly string[]
}

/** The commits an update says, by whom the log says paused or went on: none for anyone else. */
function commitsOf(by: By | undefined): UpdatedCommits {
  if (by === undefined || !('openagent' in by) || by.openagent !== 'update') return {}
  return { ...(by.from !== undefined ? { from: by.from } : {}), ...(by.to !== undefined ? { to: by.to } : {}) }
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
      stops.set(e, { updated: e.by !== undefined && 'openagent' in e.by && e.by.openagent === 'update', commits: commitsOf(e.by), wentOn: false, cutOff: [] })
      continue
    }
    if (!isPrompt(e)) continue
    const restart = restartOf(e.event.prompt)
    if (restart !== undefined) {
      const commits = { ...(paused !== undefined ? stops.get(paused)?.commits : {}), ...commitsOf(e.event.by) }
      const pausedAt = paused?.at !== undefined ? Date.parse(paused.at) : Number.NaN
      const wentOnAt = e.at !== undefined ? Date.parse(e.at) : Number.NaN
      const pausedMs = wentOnAt - pausedAt
      const stop: RestartStop = { updated: restart.updated, commits, wentOn: true, ...(Number.isFinite(pausedMs) && pausedMs >= 0 ? { pausedMs } : {}), cutOff: restart.cutOff }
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

/** The card's title: "Updating OpenAgent" while it is away, "OpenAgent updated" once the session went on; the same of a restart. */
export function restartTitle(stop: RestartStop): string {
  if (stop.wentOn) return `OpenAgent ${stop.updated ? 'updated' : 'restarted'}`
  return `${stop.updated ? 'Updating' : 'Restarting'} OpenAgent`
}

/** The card's grey line: the session is paused and goes on by itself, then how long it stood paused and that it went on. */
export function restartSaid(stop: RestartStop): string {
  if (!stop.wentOn) return 'The session is paused and goes on by itself.'
  return `The session paused${stop.pausedMs !== undefined ? ` for ${formatElapsed(stop.pausedMs)}` : ''} and went on by itself.`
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
  return `It ended ${named.join('; ')}${more > 0 ? ` and ${more} more` : ''}.`
}
