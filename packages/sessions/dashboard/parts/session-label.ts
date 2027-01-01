import type { SessionMeta } from '../../src/rows/row.js'
import { sessionName } from './session-name.js'
import { formatDateTimeShort } from '@openagt/ui/module/sessions'

// What to call a session in a list, and when a list should wait for that name rather than show the
// person's prompt and swap it a second later ({@link awaitingName}).
//
// The session's own short name comes first, the two to five words a small model gave it when the
// session opened (sessions' `engine/title.ts`), as Claude Code on the web names one. It is what a
// list is for: "README.md condensing" over the paragraph the person typed.
//
// `intent` is what the user typed, and it is often absent: a session whose record carries no
// ask has none. The rail used to print a bold "(no prompt)" for those
// and push the one fact that did identify them, the timestamp, into small muted text beside it.
// So the loudest thing on most rows said nothing, and the rows were told apart by the quietest.
//
// The fallbacks in order: the branch the agent named its work with (#326/#1725), then when nothing
// describes the agent, the time it started. A date is a poor name but a real one, and it belongs
// on the line that identifies the row. All but the date are `sessionName`, the rule "Waiting on human"
// names its sessions by too, so a session goes by one name everywhere.
export function sessionLabel(session: Pick<SessionMeta, 'id' | 'title' | 'intent' | 'branch' | 'startedAt'>): string {
  return sessionName(session) ?? formatDateTimeShort(session.startedAt)
}

/**
 * How long a row waits at most, empty, for the name a session was started with to arrive ({@link awaitingName}).
 *
 * A name comes about a second after Start (OpenAgent's naming session waits for it), a few
 * seconds when the session asks on its own, and the ask gives up after a minute; past that the
 * row has waited long enough and shows what the person typed instead.
 */
export const NAMING_WAIT_MS = 60_000

/**
 * Whether a row should wait, rather than put the person's whole prompt where the name is going.
 *
 * A session is named moments after it starts, so a row that opens with the prompt swaps it for the name
 * a second later — the one flicker in a list that is otherwise still. Claude Code on the web has the
 * name from the first frame because it makes one server-side; ours is a model's answer, so the row
 * holds the place instead of filling it with something it is about to throw away.
 *
 * Only while the session's card says its name is being asked for ({@link SessionMeta.naming}) and it is at
 * work: naming turned off, a session too old, a session that already has one, a session no name is asked for (a
 * slash command, named from its report at its end) or whose ask ended without one, and a session that
 * ended or waits on the person (which "Waiting on human" already names) are
 * answered right away.
 */
export function awaitingName(session: Pick<SessionMeta, 'title' | 'naming' | 'startedAt' | 'status'>, naming: boolean, now = Date.now()): boolean {
  if (!naming || session.naming !== true || session.status !== 'running' || session.title !== undefined) return false
  const started = Date.parse(session.startedAt)
  return Number.isFinite(started) && now - started < NAMING_WAIT_MS
}
