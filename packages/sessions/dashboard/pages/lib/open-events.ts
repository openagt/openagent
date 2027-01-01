import { heard, SESSIONS_ID } from '@openagt/ui/module/sessions'
import { eventsAddress, SILENT_AT_MOST_MS } from '../../../src/in-dashboard/events-address.js'
import type { PageFeedEvent } from '../../../src/log/stream.js'

/**
 * A live feed of one session's events: `listen` per event, and `onClose` telling a clean end (the
 * server is done: a session that is not here) apart from a dropped one (retry with backoff). That
 * distinction is the whole reason the feed can say "OpenAgent is not answering" instead of looking
 * like a quiet agent.
 */
export interface EventChannel {
  listen(onEvent: (event: PageFeedEvent) => void): void
  onClose(onClosed: (err?: Error) => void): void
  close(): void
}

/**
 * Subscribe to a session's events, which this package's route streams (`src/events-route.ts`).
 * Rejects when the subscription itself fails, which the caller retries; a stream that opens and later
 * dies closes with an error instead. One that is not answered, or then says nothing, for
 * {@link SILENT_AT_MOST_MS} is dropped as one that died.
 *
 * Read with `fetch` rather than `EventSource` because `EventSource` reconnects on its own
 * schedule, which would fight the caller's backoff and erase the clean-vs-dropped distinction —
 * it reports every end as an error and retries even the ones that meant "done".
 *
 * `from`: the place in the session's log of the first line the page holds; the feed replays the lines
 * from there on. Without it, the log's end: its last turn or so.
 */
export async function openEvents(projectId: string, sessionId: string, from?: number): Promise<EventChannel> {
  const address = eventsAddress({ ...(projectId !== SESSIONS_ID ? { projectId } : {}), sessionId, ...(from !== undefined ? { from } : {}) })
  const controller = new AbortController()
  // Heard nothing for too long: given up as dropped, never as the caller's own close. Before the
  // answer, its request is let go; after, the stream too, closed as one that died.
  let silent = false
  let giveUp = (): void => controller.abort()
  let quiet: ReturnType<typeof setTimeout> | undefined
  const heardNow = (): void => {
    clearTimeout(quiet)
    quiet = setTimeout(() => {
      silent = true
      giveUp()
    }, SILENT_AT_MOST_MS)
  }
  heardNow()
  const res = await fetch(address, { signal: controller.signal }).catch((err: unknown) => {
    clearTimeout(quiet)
    throw silent ? new Error('the events stream did not answer') : err
  })
  if (!res.ok || !res.body) {
    clearTimeout(quiet)
    throw new Error(`could not subscribe to events (${res.status})`)
  }
  const reader = res.body.getReader()

  let onEvent: ((event: PageFeedEvent) => void) | undefined
  // What comes before anyone listens: the stream is read from the moment it opens, and a server
  // that has the session's first lines already sends them at once. Dropped, the prompt went missing.
  const held: PageFeedEvent[] = []
  let onClosed: ((err?: Error) => void) | undefined
  let closed = false
  const finish = (err?: Error): void => {
    clearTimeout(quiet)
    if (closed) return
    closed = true
    onClosed?.(err)
  }
  giveUp = () => {
    controller.abort()
    void reader.cancel().catch(() => {})
    finish(new Error('the events stream went silent'))
  }
  heardNow()

  void (async () => {
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        heard()
        heardNow()
        buffer += decoder.decode(value, { stream: true })
        // SSE frames are separated by a blank line; a partial one waits for the rest.
        let split = buffer.indexOf('\n\n')
        for (; split >= 0; split = buffer.indexOf('\n\n')) {
          const frame = buffer.slice(0, split)
          buffer = buffer.slice(split + 2)
          const data = frame
            .split('\n')
            .filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).trim())
            .join('')
          if (!data) continue
          try {
            const event = JSON.parse(data) as PageFeedEvent
            if (onEvent) onEvent(event)
            else held.push(event)
          } catch {
            // A torn frame is one lost event, not a dead feed.
          }
        }
      }
      finish() // the server ended it: a clean close
    } catch (err) {
      // An abort is our own `close()`, which is not an outage (one for a stream gone silent closed it already).
      finish(controller.signal.aborted ? undefined : err instanceof Error ? err : new Error(String(err)))
    }
  })()

  return {
    listen: cb => {
      onEvent = cb
      for (const event of held.splice(0)) cb(event)
    },
    onClose: cb => {
      onClosed = cb
      if (closed) cb()
    },
    close: () => {
      if (!closed) controller.abort()
      finish()
    },
  }
}
