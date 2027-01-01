import { projectNameOf, repositoryAddress } from '@openagt/git'

/** A project, as a module is given it. */
export interface ProjectRef {
  /** The registry's id for it. */
  id: string
  /** Its name, as a person reads it. */
  name: string
  /** Its folder on this computer: the clone's own, never one of its worktrees. */
  dir: string
  /**
   * Its repository's address, origin's, as OpenAgent names a repository on every computer:
   * `host/path` in lower case (`github.com/me/shop`). None for a project with no remote, which
   * stays on this computer.
   */
  remote?: string
}

/** The project at `dir`, as a module is given it: its name and its repository's address read off its clone. */
export async function projectRefAt(id: string, dir: string): Promise<ProjectRef> {
  const remote = await repositoryAddress(dir)
  return { id, name: await projectNameOf(dir), dir, ...(remote !== undefined ? { remote } : {}) }
}

/**
 * The directory, under a project root, that holds OpenAgent's own files on this computer: a session's
 * live files, a module's own. Hidden from git by an ignore file of its own, written when the folder
 * becomes a project (projects' `install.ts`).
 */
export const OPENAGENT_DIR = '.openagent'
