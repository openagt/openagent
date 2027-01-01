import { useEffect, useMemo, useState } from 'react'
import type { SessionEvent } from '../../../src/log/session-event.js'
import type { LogWindow } from '../../../src/log/log-window.js'
import { useLoaded } from '@openagt/ui/module'
import { reachingBack } from '../../../src/browser.js'
import { sessionLogKey, readSessionLogAhead } from '@openagt/sessions/parts'
import { agentOutcome, isAgentActive } from './live-state.js'
import { projectSessions } from '../../parts/server.js'

// The log an agent's page shows (#1026), whether the agent is running or finished: while it is live
// the log arrives over the channel, and once it ends the archived copy is read and swapped in
// behind the events already on screen.
//
// Both are the end of the session's log, not the whole of it (`src/log/log-window.ts`), each by its place
// in the log: they are compared by where they end, and the one shown reaches as far back as
// either does, so the lines read on a scroll up (they are put before the channel's) stay shown
// whichever of the two the page shows.

/**
 * The log to show for one agent, given its live channel's lines (`channel`), whether the channel's replay of
 * the lines already written is in (`replayed`), and whether it is still running (`live`; `null`
 * while the list of sessions has not been read).
 */
export function useSessionFeed(
  projectId: string,
  sessionId: string,
  live: boolean | null,
  channel: LogWindow,
  replayed: boolean,
): {
  /** The archived log, once read: `null` while the agent works, and until the read has answered. */
  archived: SessionEvent[] | null
  /** The events the page shows. */
  shown: SessionEvent[]
  /** Those events by their place in the session's log, with what the page reads of the ones before them. */
  window: LogWindow
  /** The shown log's current leg has not ended. */
  active: boolean
  /** Live as the feed knows it, which can be before the list of sessions does. */
  feedLive: boolean
} {
  const working = live === true
  // The archived log, read only once the agent has ended: while it runs, the channel is the truth.
  // `archiveBehind` re-reads it whenever the live channel has outgrown the copy on screen (#1460):
  // a resumed session streams new events while `live` is still false for a poll round-trip, and a
  // line written as a clean session is recorded only ever lands in the archive — its worktree journal is
  // torn down with the worktree — so without this the PR line waited for a manual refresh.
  const [archiveBehind, setArchiveBehind] = useState(0)
  const events = channel.events
  const record = useLoaded<LogWindow | null>(
    live === false ? () => projectSessions.log(projectId, { sessionId }) : null,
    null,
    [projectId, sessionId, live, archiveBehind],
    // Going back to an ended session shows its log at once, as last read, while it is read again.
    { remember: sessionLogKey(projectId, sessionId) },
  )
  // Whether the session works is not known before the list of sessions is read: its saved log is read
  // beside that list rather than after it, and an ended session's page has it as the list says it ended
  // (the session page's reads went one after another: the projects, the sessions, then the log).
  useEffect(() => {
    if (live === null) readSessionLogAhead(projectId, sessionId)
  }, [projectId, sessionId, live])
  const archived = record?.events ?? null
  // Where each ends in the session's log: the two start where they were cut, not at the same line.
  const channelEnd = channel.from + events.length
  const recordEnd = record ? record.from + record.events.length : 0
  // The page is mounted un-keyed, so switching agents only swaps props: a stale `archiveBehind`
  // can swallow the catch-up re-read on an equal-length collision.
  useEffect(() => setArchiveBehind(0), [sessionId])

  // The events already on screen keep their place while the archived copy is read, so an agent
  // ending swaps the source without blanking the output. An EMPTY archive never replaces them
  // either (#1383): `log` answers no line both for "gone" and for "not archived yet", and a Stop
  // races the archive write — swapping the live feed for that `[]` blanked the view to "This
  // session has no events." until a manual refresh.
  //
  // A STALE archive never wins either (#1460): on Resume the channel streams the new leg while
  // `live` waits on the 2s sessions poll, and serving the frozen archive for that window is what made
  // the whole continuation land in one jolting commit — or, when the poll lost the race entirely,
  // not render at all until a refresh. The channel is preferred the moment it knows more; the
  // archive is re-read behind it (`archiveBehind` above) and takes back over once it has caught
  // up, which is also how the epilogue's archive-only events reach the screen.
  //
  // "Knows more" is only trustworthy when the channel is this agent's OWN journal. It is not
  // guaranteed to be: the page is not mounted anew for another agent, and until the channel is
  // reset for it, its events are the agent before's — a longer foreign feed must never beat the
  // agent's archive. The archive is the agent's own record, so its opening event is the
  // fingerprint the channel has to match; an unloaded or empty archive can't be checked and keeps
  // the pre-existing show-the-feed fallback. The two are cut where the log's last turns were when
  // each was read: only two that start at the same line can be checked by it.
  const sameJournal =
    !record?.events.length || events.length === 0 || record.from !== channel.from || JSON.stringify(events[0]) === JSON.stringify(record.events[0])
  const feedAhead = sameJournal && events.length > 0 && channelEnd > recordEnd
  const fromRecord = !working && record !== null && record.events.length > 0 && !feedAhead
  // The one shown reaches back as far as the other does: the lines read on a scroll up are the
  // channel's, and an ended session's record is cut at its last turn.
  const window = useMemo(() => (fromRecord ? reachingBack(record, sameJournal ? channel : null) : working ? channel : reachingBack(channel, sameJournal ? record : null)), [fromRecord, working, record, channel, sameJournal])
  const shown = window.events
  useEffect(() => {
    if (live === false && archived !== null && feedAhead) setArchiveBehind(channelEnd)
  }, [live, archived, feedAhead, channelEnd])

  // Live as the FEED knows it (#1460): the agents poll takes up to 2s to notice a resumed session,
  // but its events are already streaming. The feed's own verdict drives the scroll contract and
  // the composer slot, so the continuation renders (and Stop takes over from Resume) the moment
  // the first event lands rather than when the poll does.
  //
  // Once the feed has shown the session going again, it keeps saying so until the log shows that turn
  // end: the archive re-read above catches up with the channel within milliseconds, the channel
  // then knows no more than it, and without this the page said "ended" again until the poll
  // landed, the spinner row flashing in between. Only a turn seen starting past an
  // archive that was read counts: before the first read the channel is ahead of nothing.
  const [resumedFor, setResumedFor] = useState<string | null>(null)
  const active = isAgentActive(shown)
  // A continued session's next leg writes nothing until its coding agent answers (agent-driver's `continuingTurn`):
  // an end among the lines the feed had when this page saw the list of sessions say it works, its replay
  // in, is the leg before's. Told by the lines' order, never their times: those are OpenAgent's
  // clock, and this browser's may be another device's.
  const [workingFrom, setWorkingFrom] = useState<{ sessionId: string; lines: number } | null>(null)
  if (!working && workingFrom !== null) setWorkingFrom(null)
  else if (working && replayed && workingFrom?.sessionId !== sessionId) setWorkingFrom({ sessionId, lines: window.from + shown.length })
  const endedSince = workingFrom?.sessionId === sessionId && shown.slice(Math.max(0, workingFrom.lines - window.from)).some(event => event.kind === 'end')
  // The feed's own end line ends it at once, with the "Stopped" it draws: the list of sessions says so up to a poll later.
  const feedLive = (working && (agentOutcome(shown) === undefined || !endedSince)) || (active && (feedAhead || resumedFor === sessionId))
  useEffect(() => {
    if (active && feedAhead && archived !== null) setResumedFor(sessionId)
    else if (!active) setResumedFor(null)
  }, [active, feedAhead, archived, sessionId])

  return { archived, shown, window, active, feedLive }
}
