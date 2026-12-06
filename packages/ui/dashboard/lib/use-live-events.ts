import { useCallback, useEffect, useRef, useState } from 'react'
import type { RunEvent } from '@openagt/hooks'
import { NO_WINDOW, reachingBack, type LogWindow } from '../../src/client.js'
import { onEvents, type EventChannel } from '../rpc/events.js'
import { onAgentBefore } from '../rpc/reads.js'
import { rememberUnder, rememberedUnder } from './use-async.js'

// The live agent feed (#405), shared. The dashboard is a projection of the selected run's diary,
// the file the run's own tool writes as the agent works, streamed over Server-Sent Events that
// push one `RunEvent` per new line. Both the main event view and the choice
// gates (#440) read this same stream, so the subscription lives here and each consumer owns one
// channel rather than opening a second.
//
// The feed is per RUN, not per project (#749): each run has a diary of its own, so the selected
// run's id picks the file to follow. Changing it resubscribes, which is what makes selecting run A
// vs run B show different output. Without an id there is nothing to follow (the daemon streams no
// run for none), so nothing is subscribed.
//
// A tab out of sight holds no stream: each stream holds one of the six connections a browser opens
// to the dashboard, shared by all its tabs, and the calls of the tab in sight waited for a free one.
// Back in sight, the feed opens again as a reconnect does: the replay swaps in whole, so the feed
// on screen never blanks.
//
// The feed is the end of the run's log, not the whole of it (`src/log-window.ts`): the stream
// replays the run's last turn or so and follows from there, and the lines before are read a batch
// at a time, when the person scrolls up to them (`loadOlder`). A stream opened again replays from
// the first line the page holds, so what was read stays read.

/** The live feed plus whether its channel is currently down (#948). */
export interface LiveEvents {
  /** The lines of the run the page holds: its end, and what was read before that. */
  events: RunEvent[]
  /** Those lines by their place in the run's log, with what the page reads of the ones before them. */
  window: LogWindow
  /** Read the batch of lines before the place `before`, which the page shows from: they are put before the ones held. */
  loadOlder: (before: number) => void
  /** That batch is being read. */
  loadingOlder: boolean
  /** True while the stream is lost and being retried — the feed may be behind reality. */
  lost: boolean
  /** The message the agent is writing, as far as it has got; empty when it is writing none. Never in `events`. */
  writing: string
  /** What the daemon held of the run when the feed was opened has all come: what comes after is new. */
  replayed: boolean
}

/** Retry delays for a lost stream: quick first, then settle at a slow poll. */
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000]

function retryDelay(attempt: number): number {
  return RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] as number
}

/**
 * How long a reconnect waits for the server's end-of-replay marker before swapping anyway
 * (#1383). Every source sends `stream-sync` the moment its replay is delivered, so this
 * deadline fires only for a replay slower than it.
 */
const SYNC_GRACE_MS = 1500

/**
 * The key the feed a run last had on this page is remembered under: going back to a run shows its
 * chat at once, while its replay comes, as the chat it was and not its first prompt alone.
 */
function feedKey(projectId: string | null, agentId: string | null | undefined): string | null {
  return projectId && agentId ? `live-feed:${projectId}:${agentId}` : null
}

function lastFeed(key: string | null): LogWindow {
  return (key !== null && rememberedUnder<LogWindow>(key)) || NO_WINDOW
}

/** How long a batch that could not be read is not asked for again: the reader is still at the top, and would ask at once. */
const OLDER_RETRY_MS = 2000

export function useLiveEvents(projectId: string | null, agentId?: string | null): LiveEvents {
  const key = feedKey(projectId, agentId)
  // The events with the run they are of: the page swaps runs without a remount, and for the frame
  // before the effect below runs, one run's events must not show as the next one's.
  const [feed, setFeed] = useState<{ key: string | null; window: LogWindow }>(() => ({ key, window: lastFeed(key) }))
  // The same, as the stream's own handlers and a read of older lines last left it: each builds on the other's.
  const page = useRef(feed)
  const show = useCallback((key: string | null, window: LogWindow) => {
    page.current = { key, window }
    setFeed(page.current)
  }, [])
  const [olderFor, setOlderFor] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const [writing, setWriting] = useState('')
  const [replayedFor, setReplayedFor] = useState<string | null>(null)

  useEffect(() => {
    if (feed.key !== null && feed.window.events.length > 0) rememberUnder(feed.key, feed.window)
  }, [feed])

  // Another run, or one just started, is a feed of its own: it starts as that run's feed was last
  // seen here, or empty, and the live tail streams the run in as soon as its diary exists.
  useEffect(() => {
    const key = feedKey(projectId, agentId)
    const kept = lastFeed(key)
    show(key, kept)
    setOlderFor(null)
    setLost(false)
    setWriting('')
    setReplayedFor(null)
    if (!projectId || !agentId) return
    let channel: EventChannel | undefined
    let cancelled = false
    let attempt = 0
    // Whether a feed of this run is on screen: a run seen before has its last one there.
    let onScreen = kept.events.length > 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let graceTimer: ReturnType<typeof setTimeout> | undefined
    // Out of sight, the feed is closed; each opening counts, so a stream that comes after the tab
    // went out of sight is closed at once, and its end retries nothing.
    let hidden = document.visibilityState === 'hidden'
    let opening = 0

    // A dead stream used to be silent: the daemon restarts, events just stop, and "the agent
    // went quiet" is indistinguishable from "the feed died" (#948). Now an errored close (or a
    // failed subscribe) flips `lost` and retries with backoff. A clean close is the server being
    // done with the channel on purpose (an unknown project) — not an outage —
    // so it neither retries nor alarms, matching the old behavior.
    const retry = () => {
      if (cancelled) return
      setLost(true)
      timer = setTimeout(subscribe, retryDelay(attempt++))
    }

    const subscribe = () => {
      // Every subscribe replays the whole log before following live, and the replay is swapped in
      // whole, on the server's stream-sync marker. Drawn as it arrived, a replay that took seconds
      // showed the run's first turn as if it were going on, its timer counting from the run's
      // start, and none of the person's later messages, until the rest came. A feed already on
      // screen (a reconnect, or a run seen before) stays while the replay streams: blanking it was
      // #1383's mid-run flicker. It is swapped at a grace deadline too when the marker is slow, so
      // the feed never shows less than it already showed (#1402's rule, applied to the live channel).
      const showing = onScreen
      const mine = ++opening
      // From the first line held, so the replay brings at least what is on screen.
      const from = page.current.key === key && page.current.window.events.length > 0 ? page.current.window.from : undefined
      // The lines the page holds from there: a replay that brought fewer is short of what is on screen, and is never swapped in.
      const onPage = (): number => (from !== undefined && page.current.key === key ? page.current.window.events.length : 0)
      void (from === undefined ? onEvents(projectId, agentId) : onEvents(projectId, agentId, from)).then(ch => {
        if (cancelled || mine !== opening) {
          void ch.close()
          return
        }
        channel = ch
        attempt = 0
        setLost(false)
        let buffer: RunEvent[] | undefined = []
        // Where the replay starts in the run's log; a stream that does not say replays all of it.
        let start: Omit<LogWindow, 'events'> = NO_WINDOW
        // The whole message just arrived: its pieces, read a beat late, would show it twice.
        let finished = ''
        // A message comes in blocks, each written from its start, and a block's whole line may come a
        // beat after the next block's pieces: the block before stays shown until its line has come,
        // so it does not go and come back. The next block's pieces wait for it.
        let lastPiece = ''
        let held = ''
        const swap = () => {
          if (cancelled || buffer === undefined) return
          const replay = buffer
          buffer = undefined
          if (replay.length > 0) onScreen = true
          // The lines held before the replay's first stay: it is the same log.
          show(key, reachingBack({ from: start.from, turns: start.turns, earlier: start.earlier, sent: start.sent, events: replay }, page.current.window))
        }
        // The deadline swaps what the replay has brought, once it has brought at least what is on
        // screen. With nothing brought yet the feed on screen stays, and the deadline runs again from
        // the first event; with less, it stays and the deadline runs again: swapped in short, a slow
        // replay emptied the chat in view (a tab back in sight: 18,400px tall, then 1,650) and
        // filled it again event by event. A replay that began only after the deadline (the stream waited behind the
        // reads a tab back in sight makes) is held to the same: swapped a deadline after its first event, a long one
        // still coming in pieces cut the chat to its first ones (11,285 characters, then 1,979) and refilled it.
        let graceSpent = false
        const atGrace = () => {
          if (buffer === undefined) return
          if (buffer.length === 0) graceSpent = true
          else if (buffer.length < onPage()) graceTimer = setTimeout(atGrace, SYNC_GRACE_MS)
          else swap()
        }
        if (showing) graceTimer = setTimeout(atGrace, SYNC_GRACE_MS)
        ch.listen(event => {
          if (event.kind === 'stream-window') {
            start = event
            return
          }
          if (event.kind === 'stream-sync') {
            if (graceTimer) clearTimeout(graceTimer)
            swap()
            setReplayedFor(agentId)
            return
          }
          if (event.kind === 'partial') {
            const text = event.text === finished ? '' : event.text
            const before = lastPiece
            lastPiece = text
            if (held === '' && before !== '' && text !== '' && !text.startsWith(before.slice(0, 40)) && before !== finished) held = before
            if (held === '') setWriting(text)
            return
          }
          // A whole message replaces its pieces, and a run that ended writes nothing more. The whole
          // line of a block held on screen lets the next block's pieces show.
          if (event.kind === 'driver' && event.event.type === 'text' && held !== '' && event.event.text.startsWith(held.slice(0, 40))) {
            finished = event.event.text
            held = ''
            setWriting(lastPiece.startsWith(finished.slice(0, 40)) ? '' : lastPiece)
          } else if ((event.kind === 'driver' && event.event.type === 'text') || event.kind === 'end') {
            finished = event.kind === 'driver' && event.event.type === 'text' ? event.event.text : ''
            held = ''
            lastPiece = ''
            setWriting('')
          }
          if (buffer) {
            buffer.push(event)
            if (graceSpent) {
              graceSpent = false
              graceTimer = setTimeout(atGrace, SYNC_GRACE_MS)
            }
          } else {
            onScreen = true
            show(key, { ...page.current.window, events: [...page.current.window.events, event] })
          }
        })
        ch.onClose(err => {
          // A close mid-replay drops the partial buffer: swapping it in would be exactly the
          // collapse this exists to prevent, and the next attempt replays from the top anyway.
          buffer = undefined
          if (graceTimer) clearTimeout(graceTimer)
          if (err && mine === opening) retry()
        })
      }, () => {
        if (mine === opening) retry()
      })
    }

    const close = () => {
      opening++
      if (timer) clearTimeout(timer)
      if (graceTimer) clearTimeout(graceTimer)
      void channel?.close()
      channel = undefined
    }
    const onVisibility = () => {
      const now = document.visibilityState === 'hidden'
      if (now === hidden) return
      hidden = now
      if (hidden) {
        close()
        // What it was writing is read again with the rest when the tab is back in sight.
        setWriting('')
      } else subscribe()
    }
    document.addEventListener('visibilitychange', onVisibility)

    if (!hidden) subscribe()
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      close()
    }
    // agentId is a dependency: selecting another agent must resubscribe to that agent's log (#749).
  }, [projectId, agentId])

  // An agent's own tail (#749) holds nothing but that agent, so the feed is its own log, whole from its first line held: also the
  // second `session` boundary a resumed session (#762) appends to the SAME journal, where slicing
  // at the last one hid everything before the resume for as long as the agent was live.
  const window = feed.key === key ? feed.window : lastFeed(key)

  // The lines before the ones shown, a batch at a time. They are put before the feed's own lines,
  // which they meet: up to the feed's first when the page shows an earlier one (an ended run's
  // record, read apart from the feed).
  const reading = useRef<string | null>(null)
  const loadOlder = useCallback(
    (before: number) => {
      if (!projectId || !agentId || key === null || reading.current === key) return
      reading.current = key
      setOlderFor(key)
      const mine = page.current.key === key ? page.current.window : NO_WINDOW
      const done = (): void => {
        if (reading.current === key) reading.current = null
        setOlderFor(was => (was === key ? null : was))
      }
      void onAgentBefore(projectId, agentId, before, mine.events.length > 0 && mine.from > before ? mine.from : undefined).then(
        batch => {
          if (page.current.key !== key) return done()
          const was = page.current.window
          const now = was.events.length === 0 ? batch : reachingBack(was, batch)
          // A batch that brought nothing before the lines held (it does not meet them) is not asked for again at once.
          if (now === was || (was.events.length > 0 && now.from >= was.from)) return void setTimeout(done, OLDER_RETRY_MS)
          show(key, now)
          done()
        },
        () => void setTimeout(done, OLDER_RETRY_MS),
      )
    },
    [projectId, agentId, key, show],
  )
  return { events: window.events, window, loadOlder, loadingOlder: olderFor === key && key !== null, lost, writing, replayed: replayedFor === agentId }
}
