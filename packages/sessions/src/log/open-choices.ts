import type { SessionQuestion } from '../session-summary.js'
import type { ChoiceRequest, SessionEvent } from './session-event.js'

/** The `choice` event carries the full request; strip the `kind` discriminant. */
type ChoiceEvent = { kind: 'choice' } & ChoiceRequest

/**
 * Every question a session still waits on, in the order asked, read off the session's events. One rule
 * for every surface that offers an answer (the session page, "Waiting on human", the write
 * that delivers the answer), so none offers what another would refuse.
 *
 * A `choice` event opens a question; asked again under the same id, the later one replaces it.
 * It closes when the agent goes on (any later event of the agent's own: the answer, or the
 * person's text, began a new turn), when a `choice-resolved` names it, and when the session ends
 * for good. An end that says `waiting` closes nothing: the session ended ON the question, its
 * checkout kept, and the answer resumes it. A session that died holding a question ends otherwise,
 * and its question goes with it (#1359): nobody would read the pick.
 */
export function pendingChoices(events: readonly SessionEvent[]): ChoiceRequest[] {
  const open = new Map<string, ChoiceRequest>()
  for (const event of events) {
    if (event.kind === 'choice-resolved') open.delete(event.id)
    else if (event.kind === 'driver') {
      // What its program loaded is no step of the agent: it may be said late, after a quick question. Nor is a message the person takes back.
      if (event.event.type !== 'loaded' && event.event.type !== 'unqueued') open.clear()
    } else if (event.kind === 'end') {
      if (event.waiting !== true) open.clear()
    } else if (event.kind === 'choice') {
      const { kind: _kind, ...request } = event as ChoiceEvent
      open.set(event.id, request)
    }
  }
  return [...open.values()]
}

/** An open question as a module is told it ({@link SessionQuestion}): the choice, with the questions asked with it. */
export function sessionQuestion({ options, next, ...choice }: ChoiceRequest): SessionQuestion {
  return { ...choice, options: [...options], ...(next !== undefined ? { next: next.map(asked => ({ ...asked, options: [...asked.options] })) } : {}) }
}

/** What a question was answered with, one id or the subset of a multi-select's, as a list of ids. */
export function pickedIds(picked: string | readonly string[]): string[] {
  return Array.isArray(picked) ? [...picked] : picked ? [picked as string] : []
}
