import type { Waiting } from '../../src/index.js'
import type { UiWorkState } from '@openagt/hooks/ui'
import { formatDuration } from './format-date.js'

// A run's state as every place says it, the one table of them: its word, how a sentence says it
// stands, its mark (the look's hexagon, `StateCell`, in the state of work it is) and the colour of
// its word. The sidebar, the Logs, a ticket, the Overview and a subagent's row all read it here, so
// one state never reads as two words or two colours.

interface RunState {
  /** The word a list prints. */
  word: string
  /** How a sentence says the run stands, after its name: "… · working". */
  said: string
  /** The mark: the state of work its hexagon draws. */
  cell: UiWorkState
  /** The word's colour. */
  tone: string
  /** The colour of its words in a row's line under the run's name, where the mark already carries the state's colour: quiet, but for what needs the person and a failure. */
  line: string
}

const QUIET = 'text-muted-foreground'

const RUN_STATES: Record<string, RunState> = {
  running: { word: 'working', said: 'working', cell: 'working', tone: 'text-info', line: QUIET },
  // Running, its agent's turn over: it waits, idle, on commands it left in the background, and on
  // nobody. Not working, nor waiting on the person: a leftover command kept a session "working".
  background: { word: 'in background', said: 'waits on its commands in the background', cell: 'idle', tone: 'text-muted-foreground', line: QUIET },
  // A run parked on a question.
  waiting: { word: 'needs answer', said: 'waits on your answer', cell: 'waiting', tone: 'text-warning', line: 'text-warning' },
  // Ended, its work still to commit, push or merge: the item that says so has the words (`runState`).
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
const stateOf = (status: string): RunState => RUN_STATES[status] ?? { word: status, said: status, cell: 'idle', tone: QUIET, line: QUIET }

/** The word a list prints for a run in this state. */
export const runWord = (status: string): string => stateOf(status).word

/** How a sentence says a run in this state stands. */
export const runSaid = (status: string): string => stateOf(status).said

/** The colour of a state's word. */
export const runTone = (status: string): string => stateOf(status).tone

/** The colour of a state's words in a row's line under the run's name. */
export const runLineTone = (status: string): string => stateOf(status).line

/** The state of work a run's mark draws. */
export const runCell = (status: string): UiWorkState => stateOf(status).cell

/** The word of a run in the background, with how long it has waited there: "in background · 19m". */
export function inBackground(since: string, now: number = Date.now()): string {
  const at = Date.parse(since)
  return Number.isNaN(at) ? runWord('background') : `${runWord('background')} · ${formatDuration(now - at)}`
}

/** What waits on the person for a run, as an item of "Waiting on human" says it. */
type Need = Pick<Waiting, 'words' | 'mark'>

/** The state an item of "Waiting on human" puts its run in: its work to commit, push or merge, else an answer. */
export const needState = (need: Need): 'waiting' | 'unlanded' => (need.mark === undefined || need.mark === 'question' ? 'waiting' : 'unlanded')

/**
 * How a run stands, the one rule for every place that says it (the sidebar, its page's header, the
 * Logs, the jump): its state, which its mark and its colour are of ({@link runCell}), and its word.
 * A run whose question waits on the person waits; else a run still going says so, in the background
 * since when its agent's turn ended on commands it waits on there; else one whose work waits on the
 * person is in that item's words ("Needs push"); else it is as it ended, a done one with a pull
 * request merged marked so. What merged is said by its requests' own marks.
 */
export function runState(
  run: { status: string; saving?: boolean | undefined; backgroundSince?: string | undefined; prs?: readonly { state?: string | undefined }[] | undefined },
  need?: Need | undefined,
  now?: number,
): { state: string; word: string } {
  const waits = need && needState(need)
  if (waits === 'waiting') return { state: waits, word: need!.words }
  if (run.status === 'waiting') return { state: 'waiting', word: runWord('waiting') }
  if (run.status === 'running') return run.backgroundSince !== undefined ? { state: 'background', word: inBackground(run.backgroundSince, now) } : { state: 'running', word: runWord('running') }
  if (waits) return { state: waits, word: need!.words }
  const state = run.saving ? 'saving' : run.status === 'done' && run.prs?.some(pr => pr.state === 'merged') ? 'landed' : run.status
  return { state, word: runWord(state) }
}

/** The groups a list of runs cut by state has, in their order. */
export const STATE_GROUPS = ['Waiting', 'Working', 'Done'] as const

/**
 * The group of {@link STATE_GROUPS} a run stands in, given what waits on the person for it: one that
 * waits by the rule of its mark ({@link runState}) is waiting, also when its agent is done or still
 * at work; one that failed or was stopped is done too; one paused for a restart goes on by itself.
 */
export function stateGroupOf(run: { status: string }, need?: Need | undefined): (typeof STATE_GROUPS)[number] {
  if (['waiting', 'unlanded'].includes(runState(run, need).state)) return 'Waiting'
  return run.status === 'running' || run.status === 'paused' ? 'Working' : 'Done'
}
