import type { SessionEvent } from './session-event.js'
import { windowOf, withoutLongTexts, type LogWindowStart } from './log-window.js'

// What a session's stream carries, and the two ways it is read: its events so far, and the part of
// it its page follows. The stream itself is read off the session's files (`reads/session-reads.ts`).

/**
 * The end-of-replay marker (#1383): a session's stream sends it once, after the events the session
 * already had, so a page that reconnects can tell "the replay is still coming" from "the session is
 * this short" and swap its feed at once instead of blanking it. What comes after it is live.
 */
interface SessionReplayed {
  kind: 'stream-sync'
}

/**
 * The message the agent is writing, as far as it has got; empty once there is none. With
 * `thought`, what the agent is thinking, as far as it has got. Never in the session's diary: a page
 * shows it until the whole message's, or the whole thought's, event arrives.
 */
interface SessionPartial {
  kind: 'partial'
  text: string
  thought?: true
}

/** What a session's stream carries: its events, the end-of-replay marker, and the message being written. */
export type SessionFeedEvent = SessionEvent | SessionReplayed | SessionPartial

/** What the page's stream of a session carries: where the window it replays starts, then what the session's stream does. */
export type PageFeedEvent = SessionFeedEvent | LogWindowStart

/** A session's stream, until `signal` aborts (`LocalSessions.events`). */
type Stream = (signal: AbortSignal) => AsyncIterable<SessionFeedEvent>

/** How long a read of a session's events waits to have them all: a session just started has its diary a moment later. */
const SO_FAR_WAIT_MS = 5_000

/** A session's events as they are now, for a reader that does not follow it: what its stream carries up to the end-of-replay marker. */
export async function eventsSoFar(stream: Stream, within = SO_FAR_WAIT_MS): Promise<SessionEvent[]> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), within)
  const events: SessionEvent[] = []
  try {
    for await (const event of stream(stop.signal)) {
      if (event.kind === 'stream-sync') break
      if (event.kind !== 'partial') events.push(event)
    }
  } finally {
    clearTimeout(timer)
    stop.abort()
  }
  return events
}

/**
 * Follow a session's events as its page does (`log-window.ts`): of the lines the session already has,
 * the last turn or so, or the ones from `from` on for a page that holds lines from there; then
 * every line after, as it is written. First comes where that window starts, before its lines; the
 * end-of-replay marker follows them. Every call comes without what it printed, which the page
 * asks for when its row is opened (`callDetail`).
 */
export async function* pageStream(stream: Stream, signal: AbortSignal, from?: number): AsyncGenerator<PageFeedEvent> {
  // The lines the session already has, until the marker says they are all in.
  let replay: SessionEvent[] | undefined = []
  for await (const event of stream(signal)) {
    if (event.kind === 'partial') yield event
    else if (event.kind !== 'stream-sync') {
      if (replay) replay.push(event)
      else yield withoutLongTexts(event)
    } else {
      if (replay) {
        const { events, ...start } = windowOf(replay, from)
        replay = undefined
        yield { kind: 'stream-window', ...start }
        yield* events
      }
      yield event
    }
  }
}
