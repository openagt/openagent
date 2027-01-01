import { hostname } from 'node:os'
import { restartedPrompt } from '../log/go-on.js'
import { appendInbox, promptLines, takeInbox, isPidAlive, FOR_RESTART, type InboxLine, type PromptLine } from '@openagt/agent-driver'
import type { AnyDiaryLine } from '../record.js'
import { listSessions } from '../record-store.js'
import { lockHolder, sessionsAlive, waitingPath } from './session-lock.js'
import { runnerMark } from './records.js'
import { detachResume } from './runner.js'

/**
 * The sessions of this computer across a stop of OpenAgent's service (#2452), which comes too as the
 * computer goes down. An update pauses none: its sessions go on, and the new OpenAgent finds them by
 * their files (#3244, `across-updates.test.ts`). As the app stops, each working session is told to pause (a signal of its own to the
 * session's process): its agent's turn is interrupted where it is, as a Stop does, and its process ends
 * with the agent's, also when the agent only waits on work in the background; the session is recorded
 * `paused`, and keeps its checkout. What was said to it that the agent had not read waits for it,
 * after one line telling the agent OpenAgent restarted. Once the app is back, each paused session is
 * resumed with what waits for it, as a message to an ended session is: the line first.
 *
 * What cannot go on: the processes the agent ran in the background (a dev server, a long test run)
 * end with its process, and a turn's work under way (a tool call) is cut where it is. The agent is
 * told, and starts again what it needs.
 *
 * A computer that goes down with no stop pauses nothing: its sessions' processes die with it. Once it
 * is up, the sweep finds each such session, its leg begun before the boot, and pauses and resumes it
 * the same way (`sweep.ts`).
 */

/** The signal that pauses a session's process for a restart: of its own, so it is never taken for a Stop (SIGINT) or a kill (SIGTERM). */
export const PAUSE_SIGNAL = 'SIGUSR2'

/** How long the app waits for its sessions to pause before it goes on stopping: within a service's stop timeout (90 s by default). */
export const PAUSE_WAIT_MS = 60_000

let pauseAsked = false
const legs = new Set<AbortController>()

/**
 * A session's process listens for {@link PAUSE_SIGNAL} from its start: one that comes before its leg
 * began pauses the leg as it begins. Without a listener, Node would end the process on it.
 */
export function listenForPause(): void {
  // Node writes a diagnostic report on the same signal when it is asked to (`--report-on-signal`, `--report-signal`): a pause is no report.
  if (process.report.signal === PAUSE_SIGNAL) process.report.reportOnSignal = false
  process.on(PAUSE_SIGNAL, () => {
    if (legs.size === 0) pauseAsked = true
    for (const stop of legs) if (!stop.signal.aborted) stop.abort(FOR_RESTART)
  })
}

/** `stop`, the leg's, aborted for a restart when the pause comes, or came already; the returned function lets it go. */
export function pausable(stop: AbortController): () => void {
  if (pauseAsked && !stop.signal.aborted) stop.abort(FOR_RESTART)
  pauseAsked = false
  legs.add(stop)
  return () => legs.delete(stop)
}

/**
 * A paused session's waiting file: the line that OpenAgent restarted first, naming `cutOff`, what its agent was still running then ({@link restartedPrompt});
 * then `lines`, the messages and answers that reached the session and its agent never read, then
 * whatever waited already. `untaken`: the session's own prompt, when its agent never took it. It waits
 * first, from whoever gave it, in place of the restart's line: no turn of the agent's was cut
 * short, so there is nothing to go on from, and the session starts as it would have.
 */
export async function parkForRestart(repo: string, id: string, lines: readonly InboxLine[], cutOff: readonly string[] = [], untaken?: PromptLine): Promise<void> {
  const waiting = waitingPath(repo, id)
  const before = await takeInbox(waiting)
  // OpenAgent's own line: the session's log says it goes on by OpenAgent.
  const first: PromptLine = untaken ?? { kind: 'message', text: restartedPrompt(cutOff), by: { openagent: 'restart' } }
  for (const line of [first, ...promptLines(lines), ...before]) await appendInbox(waiting, line)
}

/**
 * What a session's diary says its agent was still running, as its turn's `cutOff` would have named
 * it: its commands with no output yet, and the work it last said goes on in the background. For a
 * session whose process went down with the computer, which named nothing as it went.
 */
export function cutOffIn(diary: readonly AnyDiaryLine[]): string[] {
  const commands = new Map<unknown, string>()
  let background: string[] = []
  for (const line of diary) {
    if (line.kind === 'action' && line['label'] === 'Bash' && typeof line['detail'] === 'string') commands.set(line['id'], line['detail'])
    else if (line.kind === 'output') commands.delete(line['id'])
    else if (line.kind === 'background' && Array.isArray(line['tasks'])) background = (line['tasks'] as Record<string, unknown>[]).map(task => String(task['command'] ?? task['description'] ?? task['id']))
  }
  return [...commands.values(), ...background]
}

/** The messages a session's diary says wait for its turn's end, never sent since, as they were queued: for a session whose process went down with the computer, and what it held with it. */
export function queuedIn(diary: readonly AnyDiaryLine[]): InboxLine[] {
  const waits = new Map<unknown, Extract<InboxLine, { kind: 'message' }>>()
  for (const line of diary) {
    if (line.kind === 'queued') {
      const { kind: _kind, at: _at, ...message } = line
      waits.set(line['id'], { ...message, kind: 'message', later: true } as Extract<InboxLine, { kind: 'message' }>)
    } else if (line.kind === 'unqueued' || line.kind === 'steered') waits.delete(line['id'])
    else if (line.kind === 'start') waits.delete([...waits].find(([, message]) => message.text === line['prompt'])?.[0])
    else if (line.kind === 'ended' && line['status'] !== 'waiting' && line['status'] !== 'paused') waits.clear()
  }
  return [...waits.values()]
}

export interface PauseDeps {
  isAlive?: (pid: number) => boolean
  kill?: (pid: number, signal: NodeJS.Signals) => void
  waitMs?: number
  /** How often the processes are looked at while they pause. */
  everyMs?: number
}

/**
 * Pause every session at work in `dirs` (the projects' folders and the sessions home) and wait, up to
 * {@link PAUSE_WAIT_MS}, for their processes to end: the processes told, by pid, by a signal. One still at work past the wait is left as it is.
 */
export async function pauseSessions(dirs: readonly string[], deps: PauseDeps = {}): Promise<number[]> {
  const isAlive = deps.isAlive ?? isPidAlive
  const kill = deps.kill ?? ((pid, signal) => process.kill(pid, signal))
  const told: number[] = []
  for (const dir of dirs) {
    for (const id of await sessionsAlive(dir, isAlive).catch((): string[] => [])) {
      const pid = await lockHolder(dir, id, isAlive)
      if (pid === undefined || pid === process.pid) continue
      try {
        kill(pid, PAUSE_SIGNAL)
        told.push(pid)
      } catch {
        // Gone between the look and the signal.
      }
    }
  }
  const deadline = Date.now() + (deps.waitMs ?? PAUSE_WAIT_MS)
  while (told.some(isAlive) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, deps.everyMs ?? 250))
  return told
}

/**
 * Resume every session of this computer in `dirs` recorded `paused`, each with what waits for it, the
 * line that it restarted first: in a process of its own, as a message to an ended session is. A session
 * someone resumed first has taken what waited, and its resume does nothing.
 */
export async function resumePaused(dirs: readonly string[], deps: { resume?: typeof detachResume; host?: string; log?: (line: string) => void } = {}): Promise<string[]> {
  const resume = deps.resume ?? detachResume
  const here = deps.host ?? hostname()
  const resumed: string[] = []
  for (const dir of dirs) {
    for (const session of await listSessions(dir).catch(() => [])) {
      if (session.status !== 'paused' || runnerMark(session)?.host !== here) continue
      try {
        await resume(dir, { id: session.id, inbox: true })
        resumed.push(session.id)
      } catch (err) {
        deps.log?.(`[openagent] the paused session ${session.id} could not go on: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
  return resumed
}
