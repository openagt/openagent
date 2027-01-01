import { limitGoOn, limitWindowWords, restartOf } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import type { DriverEvent } from '@openagt/agent-driver/browser'
import { formatResetMoment } from '@openagt/ui/module'

/**
 * The chat's own words for the rows that are neither a message, a step, nor a card: how a session
 * ended, what it reported, where its work is, where the usage limit stands.
 *
 * The terminal writes those lines for a terminal — `■ stopped`, `  branch: fix-the-thing`,
 * `✗ usage limit reached (five_hour), resets 2026-10-16T18:30:00.000Z` — with a glyph for the kind,
 * two spaces for depth and a computer's spelling of a time. In a chat none of that reads: there is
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
export function rowWords(e: SessionEvent): RowWords | undefined {
  switch (e.kind) {
    case 'end':
      // A clean end and an end waiting on an answer are no rows at all: the chat drops them
      // before this is asked. A stopped one is the person's bubble or the chat's rule, with this word in it.
      // Paused by OpenAgent itself, for an update or to start again: the same rule, with a line under it (`restart-stop.ts`).
      if (e.stopped || e.paused) return { said: 'Stopped' }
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
    case 'intent':
      return { said: 'Asked for', thing: e.text }
    case 'driver':
      return driverWords(e.event)
    default:
      return undefined
  }
}

function driverWords(event: DriverEvent): RowWords | undefined {
  switch (event.type) {
    // OpenAgent's own prompt to a session a usage limit stopped: its note, where the person's message would be. The one
    // to a session it paused to restart is said by the rule of that stop (`restart-stop.ts`).
    case 'start': {
      const limit = limitGoOn(event.prompt)
      if (limit === undefined) return undefined
      if ('switched' in limit) return { said: `${limit.switched.refused ? `${limit.switched.agent} refused the account` : 'A usage limit stopped the agent'}, so the session continued on another ${limit.switched.agent} account.` }
      return { said: 'The session continued after a usage limit stopped it.' }
    }
    case 'notice':
      return { said: event.message }
    case 'error':
      return { said: 'The agent reported an error', detail: event.message }
    case 'rate-limit': {
      // The reading is a row only when the usage limit is almost reached or reached (EventList drops the rest), and the
      // time it comes back is said on the reader's own clock, not in the computer's spelling.
      const window = limitWindowWords(event.limit.window)
      const resets = formatResetMoment(event.limit.resetsAt)
      if (event.limit.status === 'rejected') return { said: `The ${window} usage limit was reached. It resets`, thing: resets }
      if (event.limit.status === 'allowed_warning') return { said: `The ${window} usage limit is almost reached. It resets`, thing: resets }
      return undefined
    }
    default:
      return undefined
  }
}
