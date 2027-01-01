import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { adoptLocalData } from './adopt.js'
import { foldersOf, lockFile, scopeFolder, type Folders } from './folders.js'
import { withLockFile, type LockFileDeps } from './lock-file.js'
import type { Scope } from './store.js'

// A scope's data by its folder, for what is read and written there as files rather than through the
// store (the sessions' records, the tickets, the queue, the designs): under the same lock as the store's
// saves of that scope.

/** Injectable seams; production takes the defaults. */
export interface DataDeps {
  lock?: LockFileDeps
  folders?: Folders
}

/** The folder a scope's data is in. A project's has in it what the project kept before it had a remote (`adopt.ts`). */
export async function dataDir(scope: Scope, deps: DataDeps = {}): Promise<string> {
  const folders = deps.folders ?? foldersOf()
  if (scope.kind === 'project') await adoptLocalData(scope.project, folders, deps.lock)
  return scopeFolder(scope, folders)
}

/** How one write of a scope's data went. */
export type DataWrite = { ok: true } | { ok: false; error: string }

/**
 * Apply one change to a scope's data, `op` handed its folder: one at a time per scope, across every
 * process on this computer. Never throws: a caller on a background tick has nothing to catch it.
 */
export async function writeData(scope: Scope, op: (dir: string) => Promise<void>, deps: DataDeps = {}): Promise<DataWrite> {
  try {
    const dir = await dataDir(scope, deps)
    await withLockFile(lockFile(scope, deps.folders ?? foldersOf()), deps.lock, () => op(dir))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** Reads of a scope's data, by paths in its folder: what is not there reads as absent. */
export interface DataReader {
  /** One file's content, or `undefined` when there is no such file. */
  read: (rel: string) => Promise<string | undefined>
  /** One directory's entries by name; `[]` when there is no such directory. */
  list: (dir: string) => Promise<string[]>
}

/** Open a scope's data for reading. */
export async function openData(scope: Scope, deps: DataDeps = {}): Promise<DataReader> {
  const dir = await dataDir(scope, deps)
  return {
    read: rel => readFile(join(dir, rel), 'utf8').catch(() => undefined),
    list: rel => readdir(join(dir, rel)).catch((): string[] => []),
  }
}

/** Remove a scope's data, for a person who removes a project and asks for its files to go too. Answers its folder when it was there. Never throws. */
export async function removeData(scope: Scope, deps: DataDeps = {}): Promise<{ ok: true; removed?: string } | { ok: false; error: string }> {
  let removed: string | undefined
  const written = await writeData(
    scope,
    async dir => {
      if (!(await stat(dir).then(() => true, () => false))) return
      await rm(dir, { recursive: true, force: true })
      removed = dir
    },
    deps,
  )
  if (!written.ok) return written
  return { ok: true, ...(removed !== undefined ? { removed } : {}) }
}
