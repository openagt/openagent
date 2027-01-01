import { formatDuration, needState, type UiWorkState, type WaitingItem } from '@openagt/ui/module'

// A session's state as every place says it, the one table of them: its word, how a sentence says it
// stands, its mark (the look's hexagon, `StateCell`, in the state of work it is) and the colour of
// its word. The sidebar, the Logs, a ticket, the Overview and a subagent's row all read it here, so
// one state never reads as two words or two colours.

interface SessionState {
  /** The word a list prints. */
  word: string
  /** How a sentence says the session stands, after its name: "… · working". */
  said: string
  /** The mark: the state of work its hexagon draws. */
  cell: UiWorkState
  /** The word's colour. */
  tone: string
  /** The colour of its words in a row's line under the session's name, where the mark already carries the state's colour: quiet, but for what needs the person and a failure. */
  line: string
}

const QUIET = 'text-muted-foreground'

const SESSION_STATES: Record<string, SessionState> = {
  running: { word: 'working', said: 'working', cell: 'working', tone: 'text-info', line: QUIET },
  // Running, its agent's turn over: it waits, idle, on commands it left in the background, and on
  // nobody. Not working, nor waiting on the person: a leftover command kept a session "working".
  background: { word: 'in background', said: 'waits on its commands in the background', cell: 'idle', tone: 'text-muted-foreground', line: QUIET },
  // A session parked on a question.
  waiting: { word: 'needs answer', said: 'waits on your answer', cell: 'waiting', tone: 'text-warning', line: 'text-warning' },
  // Ended, its work still to commit, push or merge: the item that says so has the words (`sessionState`).
  unlanded: { word: 'needs merge', said: 'waits on your merge', cell: 'unlanded', tone: 'text-success', line: 'text-success' },
  saving: { word: 'saving…', said: 'saving', cell: 'working', tone: 'text-muted-foreground', line: QUIET },
  done: { word: 'done', said: 'done', cell: 'done', tone: QUIET, line: QUIET },
  // Done, and a pull request of it merged: the same word, its mark filled.
  landed: { word: 'done', said: 'done', cell: 'landed', tone: QUIET, line: QUIET },
  stopped: { word: 'stopped', said: 'stopped', cell: 'stopped', tone: QUIET, line: QUIET },
  // Paused while OpenAgent restarts (its service's stop): it goes on by itself once OpenAgent is back.
  paused: { word: 'paused for restart', said: 'paused while OpenAgent restarts', cell: 'queued', tone: QUIET, line: QUIET },
  failed: { word: 'failed', said: 'failed', cell: 'failed', tone: 'text-danger', line: 'text-danger' },
}

/** A state this table does not name reads as itself, its hexagon empty. */
const stateOf = (status: string): SessionState => SESSION_STATES[status] ?? { word: status, said: status, cell: 'idle', tone: QUIET, line: QUIET }

/** The word a list prints for a session in this state. */
export const sessionWord = (status: string): string => stateOf(status).word

/** How a sentence says a session in this state stands. */
export const sessionSaid = (status: string): string => stateOf(status).said

/** The colour of a state's word. */
export const sessionTone = (status: string): string => stateOf(status).tone

/** The colour of a state's words in a row's line under the session's name. */
export const sessionLineTone = (status: string): string => stateOf(status).line

/** The state of work a session's mark draws. */
export const sessionCell = (status: string): UiWorkState => stateOf(status).cell

/** The word of a session in the background, with how long it has waited there: "in background · 19m". */
export function inBackground(since: string, now: number = Date.now()): string {
  const at = Date.parse(since)
  return Number.isNaN(at) ? sessionWord('background') : `${sessionWord('background')} · ${formatDuration(now - at)}`
}

/** What waits on the person for a session, as an item of "Waiting on human" says it. */
type Need = Pick<WaitingItem, 'words' | 'mark'>

/**
 * How a session stands, the one rule for every place that says it (the sidebar, its page's header, the
 * Logs, the jump): its state, which its mark and its colour are of ({@link sessionCell}), and its word.
 * A session whose question waits on the person waits; else a session still going says so, in the background
 * since when its agent's turn ended on commands it waits on there; else one whose work waits on the
 * person is in that item's words ("Needs push"); else it is as it ended, a done one with a pull
 * request merged marked so. What merged is said by its requests' own marks.
 */
export function sessionState(
  session: { status: string; saving?: boolean | undefined; backgroundSince?: string | undefined; prs?: readonly { state?: string | undefined }[] | undefined },
  need?: Need | undefined,
  now?: number,
): { state: string; word: string } {
  const waits = need && needState(need)
  if (waits === 'waiting') return { state: waits, word: need!.words }
  if (session.status === 'waiting') return { state: 'waiting', word: sessionWord('waiting') }
  if (session.status === 'running') return session.backgroundSince !== undefined ? { state: 'background', word: inBackground(session.backgroundSince, now) } : { state: 'running', word: sessionWord('running') }
  if (waits) return { state: waits, word: need!.words }
  const state = session.saving ? 'saving' : session.status === 'done' && session.prs?.some(pr => pr.state === 'merged') ? 'landed' : session.status
  return { state, word: sessionWord(state) }
}

/** The groups a list of sessions cut by state has, in their order. */
export const STATE_GROUPS = ['Waiting', 'Working', 'Done'] as const

/**
 * The group of {@link STATE_GROUPS} a session stands in, given what waits on the person for it: one that
 * waits by the rule of its mark ({@link sessionState}) is waiting, also when its agent is done or still
 * at work; one that failed or was stopped is done too; one paused for a restart goes on by itself.
 */
export function stateGroupOf(session: { status: string }, need?: Need | undefined): (typeof STATE_GROUPS)[number] {
  if (['waiting', 'unlanded'].includes(sessionState(session, need).state)) return 'Waiting'
  return session.status === 'running' || session.status === 'paused' ? 'Working' : 'Done'
}
