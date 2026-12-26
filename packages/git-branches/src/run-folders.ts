import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionsHome, sessionsHomeOf, type GitRunner, type Reclaimed, type ReclaimedRun, type RunFolder, type RunFolders } from '@openagt/hooks'
import { agentBranchName } from './branch-names.js'
import { nodeGitRunner } from './git.js'
import { dropInFolder, isInFolder } from './in-folder.js'
import { discardWorktree, reclaimWorktree } from './reclaim.js'
import { dropScratch } from './scratch.js'
import { SESSION_FOLDER_STAYS } from './session-folder.js'
import { listSessionFolders, sessionFolder } from './sessions.js'
import { projectRoot, worktreeBranch, worktreeDirEntries, worktreePath } from './worktree.js'

/**
 * The runs' own folders (`run.folder`): a run's checkout of its project, the folder in its place of
 * a run that works in the project's own (`in-folder.ts`), or the session's folder in the sessions
 * home of one with no project. This module's steps make them (`module.ts`); here they are found
 * again and let go, by whatever process shows, deletes or sweeps the runs.
 */
export function runFolders(git: GitRunner = nodeGitRunner()): RunFolders {
  return {
    placeOf: async folder => (await sessionsHomeOf(folder)) ?? projectRoot(folder, git),

    async find(place, id) {
      const home = await sessionsHomeOf(place)
      const path = home !== undefined ? sessionFolder(home, id) : worktreePath(place, id)
      if (!(await isDirectory(path))) return undefined
      return home !== undefined ? { id, path, work: path } : checkoutAt(place, id, path)
    },

    async list(place) {
      const home = await sessionsHomeOf(place)
      if (home !== undefined) return (await listSessionFolders(home)).map(({ id, path }) => ({ id, path, work: path }))
      return Promise.all((await worktreeDirEntries(place)).map(({ agentId, path }) => checkoutAt(place, agentId, path)))
    },

    /**
     * A session's folder in the sessions home, or the run's checkout of the project, its uncommitted
     * work with it, and its scratch folder: the session is being thrown away, where Remove worktree
     * would keep a checkout holding any. Its branch and its commits stay: a branch may carry merged
     * work or an open pull request, and that is git's.
     */
    async remove(place, id) {
      const home = await sessionsHomeOf(place)
      if (home !== undefined) return rm(sessionFolder(home, id), { recursive: true, force: true })
      // One that worked in the project's folder has no checkout: what it did there is the person's now, and stays.
      if (await dropInFolder(place, id, 'all')) return
      const checkout = worktreePath(place, id)
      if (await isDirectory(checkout)) {
        const dropped = await discardWorktree(place, checkout, { git })
        if (!dropped.ok) throw new Error(`its folder ${checkout} is not a git worktree; left alone`)
      }
      // Its scratch folder, in its session's folder, whatever still uses it, and whether its checkout went now or before.
      await dropScratch(sessionsHome(), id, 'all')
    },

    reclaim: (place, id, run) => reclaim(place, id, run, git),
  }
}

/** The own folder of the run `id` of the project at `place`: its checkout, at the branch it has out while git can read it there (its clean-up may be removing it), or its folder beside the project's. */
async function checkoutAt(place: string, id: string, path: string): Promise<RunFolder> {
  const branch = await worktreeBranch(path).catch(() => undefined)
  // Without a `.git` of its own, git in that folder would read the project's own checkout, and its branch would pass for the run's.
  const work = branch !== undefined || (await stat(join(path, '.git')).then(() => true, () => false)) ? path : (await isInFolder(place, id)) ? place : undefined
  return { id, path, ...(branch !== undefined ? { branch } : {}), ...(work !== undefined ? { work } : {}) }
}

/**
 * A session's folder is where its run worked: it stays, whatever the run's end. A checkout goes by
 * the branches rule (`reclaim.ts`), kept while its branch holds work that is not merged, and, for a
 * run that committed nothing, while it had a message lately. The own folder of one that worked in
 * the project's holds none of its work: it goes once its record is saved and it had no message for
 * a while.
 */
async function reclaim(place: string, id: string, run: ReclaimedRun, git: GitRunner): Promise<Reclaimed> {
  if ((await sessionsHomeOf(place)) !== undefined) return { reclaimed: false, reason: SESSION_FOLDER_STAYS }
  if (await isInFolder(place, id)) return run.recorded && !run.lately && (await dropInFolder(place, id, 'unused')) ? { reclaimed: true } : { reclaimed: false, reason: 'next-message' }
  const outcome = await reclaimWorktree(place, worktreePath(place, id), {
    birthBranch: agentBranchName(id),
    ...(run.baseCommit !== undefined ? { from: run.baseCommit } : {}),
    keepWork: { empty: run.lately, merged: run.merged },
    git,
  })
  return outcome.ok ? { reclaimed: true, ...(outcome.branchesDeleted ? { deleted: outcome.branchesDeleted } : {}) } : { reclaimed: false, reason: outcome.reason }
}

function isDirectory(path: string): Promise<boolean> {
  return stat(path).then(found => found.isDirectory(), () => false)
}
