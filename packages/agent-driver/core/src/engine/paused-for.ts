import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { OpenAgentDid } from '@openagt/hooks'
import { RUNNER_DIR, RUNS_DIR } from './names.js'

/**
 * Where the app, as it pauses a run, says an update is why it restarts (`restart.ts`): the pause is
 * a signal, which carries no reason. There only for an update: a restart with no update (the
 * machine started again, the service's stop) is said as a restart alone.
 */
export function updatedPath(repo: string, id: string): string {
  return join(repo, RUNNER_DIR, RUNS_DIR, `${id}.updated`)
}

/** Why OpenAgent paused the run `id` of `repo`, as the run's log says who paused it: to update itself, or to start again. */
export async function pausedFor(repo: string, id: string): Promise<OpenAgentDid> {
  return (await stat(updatedPath(repo, id)).then(() => true, () => false)) ? { openagent: 'update' } : { openagent: 'restart' }
}
