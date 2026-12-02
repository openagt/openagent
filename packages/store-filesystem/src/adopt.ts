import { mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { withLockFile, type LockFileDeps } from '@openagt/git-branches'
import type { ProjectRef } from '@openagt/hooks'
import { lockNamed, projectKey, PROJECTS_DIR, type Folders } from './folders.js'

// A project's data is kept under its repository's address, or under `local/` and its folder's path
// while it has no remote. A project that gets a remote (its agent made the repository and added it
// as origin) is the same project: what it kept under `local/` (its settings, its sessions' records,
// its tickets) comes with it, the first time it is found with the remote.

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

/** The folder, in the person's folder, of the project's data under `key`; and its lock's name. */
function placeOf(key: string, folders: Folders): { dir: string; lock: string } {
  const path = join(PROJECTS_DIR, ...key.split('/'))
  return { dir: join(folders.personal, path), lock: lockNamed(path, folders) }
}

/**
 * Move what a project with a remote kept while it had none into the remote's folder: every file
 * and folder the remote's lacks is moved there; a file both have stays as the remote's has it, as
 * it was written since. The old folder goes, with the folders above it it leaves empty. Nothing to
 * do for a project with no remote or nothing kept under `local/`. Under both folders' locks, so no
 * save of either is made meanwhile: a caller holding one of them must not call it.
 */
export async function adoptLocalData(project: Pick<ProjectRef, 'dir' | 'remote'>, folders: Folders, lock?: LockFileDeps): Promise<void> {
  if (project.remote === undefined) return
  const from = placeOf(projectKey({ dir: project.dir }), folders)
  const to = placeOf(projectKey(project), folders)
  if (from.dir === to.dir || !(await exists(from.dir))) return
  await withLockFile(from.lock, lock, () =>
    withLockFile(to.lock, lock, async () => {
      if (!(await exists(from.dir))) return
      await moveInto(from.dir, to.dir)
      await removeEmptyUp(from.dir, join(folders.personal, PROJECTS_DIR))
    }),
  )
}

/** Move every entry of `from` that `to` lacks into it, folders entry by entry where both have one; what is left of `from` is removed. */
async function moveInto(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name)
    const target = join(to, entry.name)
    const there = await stat(target).catch(() => undefined)
    if (there === undefined) await rename(source, target)
    else if (entry.isDirectory() && there.isDirectory()) await moveInto(source, target)
  }
  await rm(from, { recursive: true, force: true })
}

/** Remove the folders above `dir` that it leaves empty, up to `top`, which stays. */
async function removeEmptyUp(dir: string, top: string): Promise<void> {
  for (let at = dirname(dir); at.startsWith(top + sep); at = dirname(at)) {
    if (!(await rmdir(at).then(() => true, () => false))) return
  }
}
