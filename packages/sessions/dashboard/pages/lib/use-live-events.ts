import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionEvent } from '../../../src/log/session-event.js'
import type { LogWindow } from '../../../src/log/log-window.js'
import { rememberedUnder, rememberUnder } from '@openagt/ui/module/sessions'
import { NO_WINDOW, reachingBack } from '../../../src/browser.js'
import { projectSessions } from '../../parts/server.js'
import { openEvents, type EventChannel } from './open-events.js'

// The live agent feed (#405), shared. The dashboard is a projection of the selected session's diary,
// the file the session's own tool writes as the agent works, streamed over Server-Sent Events that
// push one `SessionEvent` per new line. Both the main event view and the choice
// gates (#440) read this same stream, so the subscription lives here and each consumer owns one
// channel rather than opening a second.
//
// The feed is per SESSION, not per project (#749): each session has a diary of its own, so the selected
// session's id picks the file to follow. Changing it resubscribes, which is what makes selecting session A
// vs session B show different output. Without an id there is nothing to follow (OpenAgent streams no
// session for none), so nothing is subscribed.
//
// A tab out of sight holds no stream: each stream holds one of the six connections a browser opens
// to the dashboard, shared by all its tabs, and the calls of the tab in sight waited for a free one.
// Back in sight, the feed opens again as a reconnect does: the replay swaps in whole, so the feed
// on screen never blanks.
//
// The feed is the end of the session's log, not the whole of it (`src/log/log-window.ts`): the stream
// replays the session's last turn or so and follows from there, and the lines before are read a batch
// at a time, when the person scrolls up to them (`loadOlder`). A stream opened again replays from
// the first line the page holds, so what was read stays read.

/** The live feed plus whether its channel is currently down (#948). */
export interface LiveEvents {
  /** The lines of the session the page holds: its end, and what was read before that. */
  events: SessionEvent[]
  /** Those lines by their place in the session's log, with what the page reads of the ones before them. */
  window: LogWindow
  /** Read the batch of lines before the place `before`, which the page shows from: they are put before the ones held. */
  loadOlder: (before: number) => void
  /** That batch is being read. */
  loadingOlder: boolean
  /** True while the stream is lost and being retried — the feed may be behind reality. */
  lost: boolean
  /** The message the agent is writing, as far as it has got; empty when it is writing none. Never in `events`. */
  writing: string
  /** What the agent is thinking, as far as it has got; empty when it is thinking nothing, or nothing it has said yet. Never in `events`. */
  thinking: string
  /** What OpenAgent held of the session when the feed was opened has all come: what comes after is new. */
  replayed: boolean
}

/** Retry delays for a lost stream: quick first, then settle at a slow poll. */
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000]

function retryDelay(attempt: number): number {
  return RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] as number
}

/**
 * The key the feed a session last had on this page is remembered under: going back to a session shows its
 * chat at once, while its replay comes, as the chat it was and not its first prompt alone.
 */
function feedKey(projectId: string | null, sessionId: string | null | undefined): string | null {
  return projectId && sessionId ? `live-feed:${projectId}:${sessionId}` : null
}

function lastFeed(key: string | null): LogWindow {
  return (key !== null && rememberedUnder<LogWindow>(key)) || NO_WINDOW
}

/** How long a batch that could not be read is not asked for again: the reader is still at the top, and would ask at once. */
const OLDER_RETRY_MS = 2000

export function useLiveEvents(projectId: string | null, sessionId?: string | null): LiveEvents {
  const key = feedKey(projectId, sessionId)
  // The events with the session they are of: the page swaps sessions without a remount, and for the frame
  // before the effect below runs, one session's events must not show as the next one's.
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
  const [thinking, setThinking] = useState('')
  const [replayedFor, setReplayedFor] = useState<string | null>(null)

  useEffect(() => {
    if (feed.key !== null && feed.window.events.length > 0) rememberUnder(feed.key, feed.window)
  }, [feed])

  // Another session, or one just started, is a feed of its own: it starts as that session's feed was last
  // seen here, or empty, and the live tail streams the session in as soon as its diary exists.
  useEffect(() => {
    const key = feedKey(projectId, sessionId)
    show(key, lastFeed(key))
    setOlderFor(null)
    setLost(false)
    setWriting('')
    setThinking('')
    setReplayedFor(null)
    if (!projectId || !sessionId) return
    let channel: EventChannel | undefined
    let cancelled = false
    let attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    // Out of sight, the feed is closed; each opening counts, so a stream that comes after the tab
    // went out of sight is closed at once, and its end retries nothing.
    let hidden = document.visibilityState === 'hidden'
    let opening = 0

    // A dead stream used to be silent: OpenAgent restarts, events just stop, and "the agent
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
      // Every subscribe replays the log before following live, and the replay is swapped in whole,
      // on the server's stream-sync marker and at no other moment. Drawn as it arrived, a replay
      // that took seconds showed the session's first turn as if it were going on, its timer counting
      // from the session's start, and none of the person's later messages, until the rest came. A feed
      // already on screen (a reconnect, a tab back in sight, a session seen before) stays while the
      // replay comes: blanking it was #1383's mid-session flicker, and the feed never shows less than
      // it already showed (#1402's rule, applied to the live channel).
      //
      // No deadline swaps it sooner. One did, once the replay held as many lines as the page: for a
      // tab back in sight after the agent had gone on working, that was the middle of the replay,
      // and every line written meanwhile was then drawn one by one as it arrived, as if the agent
      // were writing it now (its steps running, its turns ending, its messages coming). The server
      // sends the replay's lines and the marker together (`pageStream`), so there is nothing
      // to show before the marker that the marker does not bring a moment later.
      const mine = ++opening
      // From the first line held, so the replay brings at least what is on screen.
      const from = page.current.key === key && page.current.window.events.length > 0 ? page.current.window.from : undefined
      void openEvents(projectId, sessionId, from).then(ch => {
        if (cancelled || mine !== opening) {
          void ch.close()
          return
        }
        channel = ch
        attempt = 0
        setLost(false)
        let buffer: SessionEvent[] | undefined = []
        // Where the replay starts in the session's log; a stream that does not say replays all of it.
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
          // The lines held before the replay's first stay: it is the same log.
          show(key, reachingBack({ from: start.from, turns: start.turns, earlier: start.earlier, sent: start.sent, events: replay }, page.current.window))
        }
        ch.listen(event => {
          if (event.kind === 'stream-window') {
            start = event
            return
          }
          if (event.kind === 'stream-sync') {
            swap()
            setReplayedFor(sessionId)
            return
          }
          // A thought being written is the live row's until the whole thought, or anything after it, comes.
          if (event.kind === 'partial' && event.thought) {
            setThinking(event.text)
            return
          }
          if (event.kind === 'partial' || event.kind === 'end' || (event.kind === 'driver' && event.event.type === 'thought' && event.event.subagent === undefined)) setThinking('')
          if (event.kind === 'partial') {
            const text = event.text === finished ? '' : event.text
            const before = lastPiece
            lastPiece = text
            if (held === '' && before !== '' && text !== '' && !text.startsWith(before.slice(0, 40)) && before !== finished) held = before
            if (held === '') setWriting(text)
            return
          }
          // A whole message replaces its pieces, and a session that ended writes nothing more. The whole
          // line of a block held on screen lets the next block's pieces show.
          // A subagent's words are none of the agent's, which it may be writing meanwhile.
          const whole = event.kind === 'driver' && event.event.type === 'text' && event.event.subagent === undefined ? event.event.text : undefined
          if (whole !== undefined && held !== '' && whole.startsWith(held.slice(0, 40))) {
            finished = whole
            held = ''
            setWriting(lastPiece.startsWith(finished.slice(0, 40)) ? '' : lastPiece)
          } else if (whole !== undefined || event.kind === 'end') {
            finished = whole ?? ''
            held = ''
            lastPiece = ''
            setWriting('')
          }
          if (buffer) buffer.push(event)
          else show(key, { ...page.current.window, events: [...page.current.window.events, event] })
        })
        ch.onClose(err => {
          // A close mid-replay drops the partial buffer: swapping it in would be exactly the
          // collapse this exists to prevent, and the next attempt replays from the top anyway.
          buffer = undefined
          if (err && mine === opening) retry()
        })
      }, () => {
        if (mine === opening) retry()
      })
    }

    const close = () => {
      opening++
      if (timer) clearTimeout(timer)
      void channel?.close()
      channel = undefined
    }
    const onVisibility = () => {
      const now = document.visibilityState === 'hidden'
      if (now === hidden) return
      hidden = now
      if (hidden) {
        close()
        // What it was writing or thinking is read again with the rest when the tab is back in sight.
        setWriting('')
        setThinking('')
      } else subscribe()
    }
    document.addEventListener('visibilitychange', onVisibility)

    if (!hidden) subscribe()
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      close()
    }
    // sessionId is a dependency: selecting another agent must resubscribe to that agent's log (#749).
  }, [projectId, sessionId])

  // An agent's own tail (#749) holds nothing but that agent, so the feed is its own log, whole from its first line held: also the
  // second `session` boundary a resumed session (#762) appends to the SAME journal, where slicing
  // at the last one hid everything before the resume for as long as the agent was live.
  const window = feed.key === key ? feed.window : lastFeed(key)

  // The lines before the ones shown, a batch at a time. They are put before the feed's own lines,
  // which they meet: up to the feed's first when the page shows an earlier one (an ended session's
  // record, read apart from the feed).
  const reading = useRef<string | null>(null)
  // A read asked for while another is under way, the furthest back of them: asked once that one ends. A jump to a message
  // not read yet is not lost to the batch the chat's top asked for as it came in sight (#2990).
  const asked = useRef<{ key: string; before: number } | null>(null)
  const loadOlder = useCallback(
    function loadOlder(before: number): void {
      if (!projectId || !sessionId || key === null) return
      if (reading.current === key) {
        if (asked.current?.key !== key || before < asked.current.before) asked.current = { key, before }
        return
      }
      reading.current = key
      setOlderFor(key)
      const mine = page.current.key === key ? page.current.window : NO_WINDOW
      const done = (): void => {
        if (reading.current === key) reading.current = null
        setOlderFor(was => (was === key ? null : was))
        const next = asked.current
        asked.current = null
        // Still before the lines held: a batch read meanwhile did not reach it.
        if (next?.key === key && page.current.key === key && next.before < page.current.window.from) loadOlder(next.before)
      }
      void projectSessions.logBefore(projectId, { sessionId, before, ...(mine.events.length > 0 && mine.from > before ? { upTo: mine.from } : {}) }).then(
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
    [projectId, sessionId, key, show],
  )
  return { events: window.events, window, loadOlder, loadingOlder: olderFor === key && key !== null, lost, writing, thinking, replayed: replayedFor === sessionId }
}
