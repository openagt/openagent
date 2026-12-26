import { dirname } from 'node:path'
import { projectScope, SESSIONS, type Scope } from '@openagt/local-data'
import { keptGit } from './git-kept.js'
import { readGit, repositoryAddress, type GitRunner } from './origin.js'
import { sessionsHomeOf } from './sessions-home.js'

/**
 * The clone's own directory, the same from any of its worktrees; `cwd` itself outside a repository.
 * Asked again only once the folder's `.git` changed (`keptGit`): every read of a project's data asks it.
 */
async function cloneOf(cwd: string, git: GitRunner): Promise<string> {
  const gitDir = (await keptGit(git, ['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd, () => []).catch(() => '')).trim()
  return gitDir ? dirname(gitDir) : cwd
}

/**
 * Whose data a folder's is (`@openagt/local-data`): the project the folder is in, the same from any
 * of the clone's worktrees, else, in the sessions home, the sessions' with no project. A folder in
 * no repository is a project of its own. Never rejects.
 */
export async function dataScopeAt(cwd: string, git: GitRunner = readGit): Promise<Scope> {
  if ((await sessionsHomeOf(cwd)) !== undefined) return SESSIONS
  const dir = await cloneOf(cwd, git)
  const remote = await repositoryAddress(dir, git)
  return projectScope({ dir, ...(remote !== undefined ? { remote } : {}) })
}
