import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { readGit, sessionsHomeOf, type Hooks, type RunFolder, type RunFolders } from '@openagt/hooks'
import { RUNNER_DIR, RUNS_DIR } from './engine/names.js'
import { hideRunnerDir } from './engine/run-lock.js'
import { handedDownHooks } from './handed-down.js'
import { isRunId } from './record.js'

/**
 * Where the runs' own folders are, which hold their live records: as the module of the distribution
 * that keeps them says (`run.folder`: git-branches makes each run a checkout), else agent-driver's
 * own. `hooks` are those of the run this process runs; the handed-down distribution's when absent.
 */
export async function runFolders(hooks?: Hooks): Promise<RunFolders> {
  return (await (hooks ?? (await handedDownHooks()))?.folders()) ?? ownFolders
}

/**
 * The runs' own folders where no module makes any: `.agent-runner/runs/<id>/` in the folder a run
 * was started in. It holds the run's live record alone: its agent works in the folder it was given,
 * on whatever that holds, so there is nothing of its work to keep or to lose with it.
 */
export const ownFolders: RunFolders = {
  async placeOf(folder) {
    return (await sessionsHomeOf(folder)) ?? ((await readGit(['rev-parse', '--show-toplevel'], folder).catch(() => '')).trim() || resolve(folder))
  },
  async find(place, id) {
    return (await stat(ownFolderPath(place, id)).then(found => found.isDirectory(), () => false)) ? ownFolderIn(place, id) : undefined
  },
  async list(place) {
    const entries = await readdir(join(place, RUNNER_DIR, RUNS_DIR), { withFileTypes: true }).catch(() => [])
    return entries.filter(entry => entry.isDirectory() && isRunId(entry.name)).map(entry => ownFolderIn(place, entry.name))
  },
  async remove(place, id) {
    await rm(ownFolderPath(place, id), { recursive: true, force: true })
  },
  // Its live record is all it holds: it goes once the run's record is saved and it had no message for a while.
  async reclaim(place, id, run) {
    if (!run.recorded || run.lately) return { reclaimed: false, reason: 'next-message' }
    await rm(ownFolderPath(place, id), { recursive: true, force: true })
    return { reclaimed: true }
  },
}

/** The own folder of the run `id` where no module makes it one ({@link ownFolders}), made. */
export async function openOwnFolder(place: string, id: string): Promise<string> {
  const path = ownFolderPath(place, id)
  await mkdir(path, { recursive: true })
  await hideRunnerDir(place)
  return path
}

function ownFolderPath(place: string, id: string): string {
  return join(place, RUNNER_DIR, RUNS_DIR, id)
}

function ownFolderIn(place: string, id: string): RunFolder {
  return { id, path: ownFolderPath(place, id), work: place }
}
