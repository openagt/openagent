import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { updatedCommitsOf, type OpenAgentDid } from '@openagt/agent-driver'
import { RUNNER_DIR, RUNS_DIR } from './names.js'

/**
 * Where the app, as it pauses a run, says an update is why it restarts (`restart.ts`): the pause is
 * a signal, which carries no reason. There only for an update, with the commits it went from and to
 * as JSON: a restart with no update (the machine started again, the service's stop) is said as a
 * restart alone.
 */
export function updatedPath(repo: string, id: string): string {
  return join(repo, RUNNER_DIR, RUNS_DIR, `${id}.updated`)
}

/** Why OpenAgent paused the run `id` of `repo`, as the run's log says who paused it: to update itself, from and to which commits, or to start again. */
export async function pausedFor(repo: string, id: string): Promise<OpenAgentDid> {
  const updated = await readFile(updatedPath(repo, id), 'utf8').catch(() => undefined)
  if (updated === undefined) return { openagent: 'restart' }
  let commits: unknown
  try {
    commits = JSON.parse(updated)
  } catch {
    // An empty or torn file still says an update was why.
  }
  return { openagent: 'update', ...updatedCommitsOf(commits) }
}
