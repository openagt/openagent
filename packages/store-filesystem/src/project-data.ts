import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { errorMessage, nodeGitRunner, sessionsHomeOf, withLockFile, type LockFileDeps } from '@openagt/git-branches'
import { keptGit, repositoryAddress, type GitRunner } from '@openagt/hooks'
import { adoptLocalData } from './adopt.js'
import { foldersOf, lockNamed, projectKey, PROJECTS_DIR, type Folders } from './folders.js'

// Where a project's agent data lives: in the person's own folder on this computer, each project's
// under `projects/<project>/`, so a project puts nothing in its repository. What OpenAgent writes
// there outside the store's chain (the runs' records, the tickets, the queue) is written here, under
// the same lock as the store's saves of that project.

/** The directory, in the person's folder, holding the records of the sessions with no project (git-branches' `sessions.ts`). */
export const SESSIONS_DIR = 'sessions'

/** Injectable seams; production takes the defaults. */
export interface ProjectDataDeps {
  git?: GitRunner
  lock?: LockFileDeps
  folders?: Folders
}

/** Where one project's data is: its path under the person's folder, which names its lock too. */
interface Place {
  folders: Folders
  path: string
}

/**
 * The name a project's directory has in the person's folder: its repository's address
 * (`github.com/me/shop`), or `local/` and its folder's path for a project with none.
 */
export async function projectKeyAt(repo: string, git: GitRunner = nodeGitRunner()): Promise<string> {
  const remote = await repositoryAddress(repo, git)
  return projectKey({ dir: repo, ...(remote !== undefined ? { remote } : {}) })
}

/**
 * The clone's own directory, the same from any of its worktrees; `cwd` itself outside a repository.
 * Asked again only once the folder's `.git` changed (`keptGit`): every read of a project's data asks it.
 */
async function cloneOf(cwd: string, git: GitRunner): Promise<string> {
  const gitDir = (await keptGit(git, ['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd, () => []).catch(() => '')).trim()
  return gitDir ? dirname(gitDir) : cwd
}

async function placeOf(cwd: string, deps: ProjectDataDeps): Promise<Place> {
  const folders = deps.folders ?? foldersOf()
  // The sessions with no project keep their records together.
  if ((await sessionsHomeOf(cwd)) !== undefined) return { folders, path: SESSIONS_DIR }
  const git = deps.git ?? nodeGitRunner()
  const dir = await cloneOf(cwd, git)
  const remote = await repositoryAddress(dir, git)
  const project = { dir, ...(remote !== undefined ? { remote } : {}) }
  // What the project kept before it had a remote comes with it (`adopt.ts`).
  await adoptLocalData(project, folders, deps.lock)
  return { folders, path: join(PROJECTS_DIR, ...projectKey(project).split('/')) }
}

/** The directory the data of the project `cwd` is in is kept in; for the sessions home, where the sessions with no project keep theirs. Never throws. */
export async function projectDataDir(cwd: string, deps: ProjectDataDeps = {}): Promise<string> {
  const { folders, path } = await placeOf(cwd, deps)
  return join(folders.personal, path)
}

/** How one write of a project's data went. */
export type DataWrite = { ok: true } | { ok: false; error: string }

/**
 * Apply one change to the project's data, `op` handed the project's directory: one at a time per
 * project, across every process on this computer. Never throws: a caller on a background tick has
 * nothing to catch it.
 */
export async function withProjectData(cwd: string, op: (dir: string) => Promise<void>, deps: ProjectDataDeps = {}): Promise<DataWrite> {
  try {
    const { folders, path } = await placeOf(cwd, deps)
    await withLockFile(lockNamed(path, folders), deps.lock, () => op(join(folders.personal, path)))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errorMessage(err) }
  }
}

/** Reads of the project's data, by paths in the project's directory: what is not there reads as absent. */
export interface ProjectReader {
  /** One file's content, or `undefined` when there is no such file. */
  read: (rel: string) => Promise<string | undefined>
  /** One directory's entries by name; `[]` when there is no such directory. */
  list: (dir: string) => Promise<string[]>
}

/** Open the project's data for reading, from anywhere in the project's clone. */
export async function openProjectReader(cwd: string, deps: ProjectDataDeps = {}): Promise<ProjectReader> {
  const dir = await projectDataDir(cwd, deps)
  return {
    read: rel => readFile(join(dir, rel), 'utf8').catch(() => undefined),
    list: rel => readdir(join(dir, rel)).catch((): string[] => []),
  }
}

/** Remove the project's data, for a person who removes a project and asks for its files to go too. Answers its directory when it was there. Never throws. */
export async function removeProjectData(cwd: string, deps: ProjectDataDeps = {}): Promise<{ ok: true; removed?: string } | { ok: false; error: string }> {
  const dir = await projectDataDir(cwd, deps)
  if (!(await stat(dir).then(() => true, () => false))) return { ok: true }
  const removed = await withProjectData(cwd, at => rm(at, { recursive: true, force: true }), deps)
  return removed.ok ? { ok: true, removed: dir } : removed
}
