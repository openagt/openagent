import { limitGoOn, restartOf, type DriverEvent, type RunEvent } from '@openagt/hooks'
import { byOpenAgent, whoWords } from '../../src/client.js'
import { formatResetMoment } from './format-date.js'

/**
 * The chat's own words for the rows that are neither a message, a step, nor a card: how a run
 * ended, what it reported, where its work is, what the model's quota is doing.
 *
 * The terminal writes those lines for a terminal — `■ stopped`, `  branch: fix-the-thing`,
 * `✗ quota exhausted (five_hour), resets 2026-10-16T18:30:00.000Z` — with a glyph for the kind,
 * two spaces for depth and a machine's spelling of a time. In a chat none of that reads: there is
 * no column to indent into, nobody is told what ■ means, and a reader wants the time on their own
 * clock. So each kind says itself here in the shape the rest of the chat already uses: a grey word
 * for what happened and, when there is one, the thing it happened to in the page's own colour,
 * which is how a tool call's row reads.
 *
 * A kind this does not name falls back to the terminal's line, so nothing can render as nothing.
 */
export interface RowWords {
  /** What happened, in grey. Wraps: a log line is a sentence, not a label. */
  said: string
  /** What it happened to, in the page's own colour: a branch, a number, a time. One line. */
  thing?: string
  /** Where `thing` leads, when it is a place to open. */
  href?: string
  /** More, under the row: what an error has to say for itself. */
  detail?: string
}

/** Whether a prompt is OpenAgent's own to the agent (it restarted, a usage limit stopped the turn), shown as its note and never as the person's message. */
export function isOpenAgentsPrompt(prompt: string): boolean {
  return restartOf(prompt) !== undefined || limitGoOn(prompt) !== undefined
}

/** The chat's words for one event, or nothing when the terminal's line is what it says. */
export function rowWords(e: RunEvent): RowWords | undefined {
  switch (e.kind) {
    case 'end':
      // A clean end and an end waiting on an answer are no rows at all: the chat drops them
      // before this is asked. A stopped one is the chat's rule, with this word in it.
      if (e.stopped) return { said: 'Stopped' }
      // Paused by OpenAgent itself, for an update or to start again: said so when its log says.
      if (e.paused) return { said: e.by !== undefined && byOpenAgent(e.by) ? `Stopped by ${whoWords(e.by)}: it goes on by itself once OpenAgent is back.` : 'Paused for an OpenAgent restart: it goes on by itself once OpenAgent is back.' }
      // Why it failed is a reason, not a name: it belongs in the sentence, not beside it.
      if (!e.ok && !e.waiting) return { said: `Failed — ${e.detail ?? 'unknown error'}` }
      return undefined
    case 'error':
      return { said: e.headline, ...(e.detail !== undefined && e.detail !== '' ? { detail: e.detail } : {}) }
    case 'settled':
      return { said: 'Done for now — waiting for your next message' }
    case 'branch':
      return { said: 'Branch', thing: e.branch }
    case 'pull-request':
      return { said: 'Pull request', thing: `#${e.number}`, href: e.url }
    case 'log':
      return { said: e.message }
    // What was done to the session from outside its agent, and who did it, named in the page's own colour.
    case 'act':
      return e.by !== undefined ? { said: `${e.act} by`, thing: whoWords(e.by) } : { said: e.act }
    case 'intent':
      return { said: 'Asked for', thing: e.text }
    case 'driver':
      return driverWords(e.event)
    default:
      return undefined
  }
}

/** The longest a command the restart ended is said in its note, and how many are named before the rest are counted. */
const ENDED_CHARS = 60
const ENDED_NAMED = 3

/**
 * What a restart ended, said short after its note: each command on one line, clipped, the first
 * few by name and the rest counted; nothing when it ended nothing.
 */
function endedBy(cutOff: readonly string[]): string {
  if (cutOff.length === 0) return ''
  const named = cutOff.slice(0, ENDED_NAMED).map(what => {
    const line = what.replace(/\s+/g, ' ').trim()
    return line.length > ENDED_CHARS ? `${line.slice(0, ENDED_CHARS - 1).trimEnd()}…` : line
  })
  const more = cutOff.length - named.length
  return ` It ended ${named.join('; ')}${more > 0 ? ` and ${more} more` : ''}.`
}

function driverWords(event: DriverEvent): RowWords | undefined {
  switch (event.type) {
    // OpenAgent's own prompt to a run it paused to restart, or one a usage limit stopped: its note, where the person's message would be.
    case 'start': {
      // "It was updated" only when an update was why: a machine started again is a restart alone.
      const restart = restartOf(event.prompt)
      if (restart !== undefined) return { said: `OpenAgent restarted${restart.updated ? ' (it was updated)' : ''} and the agent went on where it was.${endedBy(restart.cutOff)}` }
      const limit = limitGoOn(event.prompt)
      if (limit === undefined) return undefined
      if ('switched' in limit) return { said: `A usage limit stopped the agent, and OpenAgent went on with another ${limit.switched.agent} account.` }
      return { said: 'The usage limit has room again, and the agent went on where it stopped.' }
    }
    case 'notice':
      return { said: event.message }
    case 'error':
      return { said: 'The agent reported an error', detail: event.message }
    case 'rate-limit': {
      // The reading is a row only when the quota is tight (EventList drops the rest), and the
      // time it comes back is said on the reader's own clock, not in the machine's spelling.
      const window = event.limit.window.replace(/_/g, '-')
      const resets = `resets ${formatResetMoment(event.limit.resetsAt)}`
      if (event.limit.status === 'rejected') return { said: `The ${window} quota is used up`, thing: resets }
      if (event.limit.status === 'allowed_warning') return { said: `The ${window} quota is running low`, thing: resets }
      return undefined
    }
    default:
      return undefined
  }
}
