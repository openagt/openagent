import { readFile, rm, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { FOR_RESTART, restartedPrompt, type InboxLine, type PromptLine } from '@openagt/hooks'
import { appendInbox, promptLines, takeInbox } from '../inbox.js'
import { listRuns } from '../record-store.js'
import { isPidAlive, lockHolder, runsAlive, waitingPath } from './run-lock.js'
import { RUNNER_DIR, RUNS_DIR } from './names.js'
import { runnerMark } from './records.js'
import { detachResume } from './runner.js'

/**
 * The runs of this computer across an OpenAgent restart (#2452): an update, or the service's stop.
 * As the app stops to start again, each working run is told to pause (a signal of its own to the
 * run's process): its agent's turn is interrupted where it is, as a Stop does, and its process ends
 * with the agent's, also when the agent only waits on work in the background; the run is recorded
 * `paused`, and keeps its checkout. What was said to it that the agent had not read waits for it,
 * after one line telling the agent OpenAgent restarted. Once the app is back, each paused run is
 * resumed with what waits for it, as a message to an ended run is: the line first.
 *
 * What cannot go on: the processes the agent ran in the background (a dev server, a long test run)
 * end with its process, and a turn's work under way (a tool call) is cut where it is. The agent is
 * told, and starts again what it needs.
 */

/** The signal that pauses a run's process for a restart: of its own, so it is never taken for a Stop (SIGINT) or a kill (SIGTERM). */
export const PAUSE_SIGNAL = 'SIGUSR2'

/** How long the app waits for its runs to pause before it goes on stopping: within a service's stop timeout (90 s by default). */
export const PAUSE_WAIT_MS = 60_000

let pauseAsked = false
const legs = new Set<AbortController>()

/**
 * A run's process listens for {@link PAUSE_SIGNAL} from its start: one that comes before its leg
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
 * Where the app, as it pauses a run, says an update is why it restarts: the pause is a signal,
 * which carries no reason. There only for an update: a restart with no update (the machine started
 * again, the service's stop) is said as a restart alone.
 */
function updatedPath(repo: string, id: string): string {
  return join(repo, RUNNER_DIR, RUNS_DIR, `${id}.updated`)
}

/**
 * A paused run's waiting file: the line that OpenAgent restarted first, saying whether an update
 * was why and naming `cutOff`, what its agent was still running then ({@link restartedPrompt});
 * then `lines`, the messages and answers that reached the run and its agent never read, then
 * whatever waited already.
 */
export async function parkForRestart(repo: string, id: string, lines: readonly InboxLine[], cutOff: readonly string[] = []): Promise<void> {
  const waiting = waitingPath(repo, id)
  const before = await takeInbox(waiting)
  const updated = await readFile(updatedPath(repo, id)).then(() => true, () => false)
  await rm(updatedPath(repo, id), { force: true })
  const restarted: PromptLine = { kind: 'message', text: restartedPrompt(cutOff, updated) }
  for (const line of [restarted, ...promptLines(lines), ...before]) await appendInbox(waiting, line)
}

export interface PauseDeps {
  /** An update is why the app restarts: the runs say so as they go on. */
  updated?: boolean
  isAlive?: (pid: number) => boolean
  kill?: (pid: number, signal: NodeJS.Signals) => void
  waitMs?: number
  /** How often the processes are looked at while they pause. */
  everyMs?: number
}

/**
 * Pause every run at work in `dirs` (the projects' folders and the sessions home) and wait, up to
 * {@link PAUSE_WAIT_MS}, for their processes to end: the processes told, by pid, each told first
 * whether an update is why. One still at work past the wait is left as it is.
 */
export async function pauseRuns(dirs: readonly string[], deps: PauseDeps = {}): Promise<number[]> {
  const isAlive = deps.isAlive ?? isPidAlive
  const kill = deps.kill ?? ((pid, signal) => process.kill(pid, signal))
  const told: number[] = []
  for (const dir of dirs) {
    for (const id of await runsAlive(dir, isAlive).catch((): string[] => [])) {
      const pid = await lockHolder(dir, id, isAlive)
      if (pid === undefined || pid === process.pid) continue
      try {
        // Said or not, the run pauses: a reason that cannot be written leaves it a restart alone.
        await (deps.updated ? writeFile(updatedPath(dir, id), '') : rm(updatedPath(dir, id), { force: true })).catch(() => undefined)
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
 * Resume every run of this computer in `dirs` recorded `paused`, each with what waits for it, the
 * line that it restarted first: in a process of its own, as a message to an ended run is. A run
 * someone resumed first has taken what waited, and its resume does nothing.
 */
export async function resumePaused(dirs: readonly string[], deps: { resume?: typeof detachResume; host?: string; log?: (line: string) => void } = {}): Promise<string[]> {
  const resume = deps.resume ?? detachResume
  const here = deps.host ?? hostname()
  const resumed: string[] = []
  for (const dir of dirs) {
    for (const run of await listRuns(dir).catch(() => [])) {
      if (run.status !== 'paused' || runnerMark(run)?.host !== here) continue
      try {
        await resume(dir, { id: run.id, inbox: true })
        resumed.push(run.id)
      } catch (err) {
        deps.log?.(`[openagent] the paused run ${run.id} could not go on: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
  return resumed
}
