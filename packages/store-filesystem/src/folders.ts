import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import type { ProjectRef, Scope } from '@openagt/hooks'

// Where each scope's files are on this computer. The person's own folder, `~/.openagent`, holds
// what is theirs and each project's data; this computer's folder, beside it, what is this
// computer's alone, the saves' locks among it. Nothing in either is ever sent anywhere.

/** The two folders the store keeps its files in. */
export interface Folders {
  /** The person's own folder: `$XDG_CONFIG_HOME/openagent` when that is set, else `~/.openagent`. */
  personal: string
  /** This computer's own folder, beside the person's: `openagent-computer`. */
  computer: string
}

/**
 * The person's own folder on this computer: `$XDG_CONFIG_HOME/openagent` when that is set (beside
 * the registry, so the one variable that moves the registry moves this too), else `~/.openagent`.
 */
export function personalFolder(env: NodeJS.ProcessEnv = process.env): string {
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, 'openagent')
  return join(env.HOME || homedir(), '.openagent')
}

/** This computer's folders, from its environment. */
export function foldersOf(env: NodeJS.ProcessEnv = process.env): Folders {
  const personal = personalFolder(env)
  return { personal, computer: `${personal}-computer` }
}

/** Where the person's scope is in their folder. */
export const PERSON_DIR = 'person'

/** Where each project's scope is in the person's folder, one folder per project. */
export const PROJECTS_DIR = 'projects'

/** Where this computer's scope is in its folder. */
export const COMPUTER_DIR = 'data'

/** Where the saves' lock files are in this computer's folder. */
export const LOCKS_DIR = 'locks'

/**
 * The name of a project's folder: its repository's address (`github.com/me/shop`), the same on
 * every computer, or `local/` and its folder's path for a project with no remote.
 */
export function projectKey(project: Pick<ProjectRef, 'dir' | 'remote'>): string {
  const key = project.remote ?? ['local', ...project.dir.split(sep)].join('/')
  return key
    .split('/')
    .filter(part => part && part !== '.' && part !== '..')
    .join('/')
}

/** The folder a scope's files are in. */
export function scopeFolder(scope: Scope, folders: Folders): string {
  if (scope.kind === 'person') return join(folders.personal, PERSON_DIR)
  if (scope.kind === 'computer') return join(folders.computer, COMPUTER_DIR)
  return join(folders.personal, PROJECTS_DIR, ...projectKey(scope.project).split('/'))
}

/** The lock file a scope's saves take, in this computer's folder. */
export function lockFile(scope: Scope, folders: Folders): string {
  return lockNamed(scope.kind === 'project' ? join(PROJECTS_DIR, ...projectKey(scope.project).split('/')) : scope.kind, folders)
}

/** The lock file called `name`, in this computer's folder. */
export function lockNamed(name: string, folders: Folders): string {
  return join(folders.computer, LOCKS_DIR, `${name}.lock`)
}
