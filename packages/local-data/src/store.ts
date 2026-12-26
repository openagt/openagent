import { projectKey } from './folders.js'

/**
 * The store: where every module keeps its data, by scope and path. What one is and the paths it
 * takes are here; the one there is keeps files on this computer (`local-store.ts`).
 */

/** A project, as its data is found by. */
export interface DataProject {
  /** Its folder on this computer: the clone's own, never one of its worktrees. */
  readonly dir: string
  /** Its repository's address, `host/path` in lower case (`github.com/me/shop`); none for a project with no remote. */
  readonly remote?: string
}

/** Whose data it is: the person's, this computer's, one project's, or the sessions' with no project. */
export type Scope = { readonly kind: 'person' } | { readonly kind: 'computer' } | { readonly kind: 'project'; readonly project: DataProject } | { readonly kind: 'sessions' }

/** The person's scope: what is theirs (their agent profiles, their name and picture). */
export const PERSON: Scope = { kind: 'person' }

/** This computer's scope: what is about it (its editor, its logins). */
export const COMPUTER: Scope = { kind: 'computer' }

/** The scope the sessions with no project keep their records in, together. */
export const SESSIONS: Scope = { kind: 'sessions' }

/** One project's scope. */
export function projectScope(project: DataProject): Scope {
  return { kind: 'project', project }
}

/** A scope in one word, for a message or a map's key: `person`, `computer`, `sessions`, `project:github.com/me/shop`. */
export function scopeKey(scope: Scope): string {
  return scope.kind === 'project' ? `project:${projectKey(scope.project)}` : scope.kind
}

/** Files to save, by path: the text each file gets, or `null` to remove it. */
export type Changes = Readonly<Record<string, string | null>>

/** A scope's files as a save finds them, for the changes it makes from them. */
export interface ScopeFiles {
  read(path: string): Promise<string | undefined>
  list(dir: string): Promise<string[]>
}

/**
 * Changes made from the files as they are when the save is made, so a change that depends on what
 * is there (a ticket claimed only while no one holds it) is made from what is current. It throws to
 * save nothing, and the save throws that.
 */
export type Update = (files: ScopeFiles) => Changes | Promise<Changes>

/** What every module reads and writes its data through. Paths are relative and `/`-separated ({@link checkPath}). */
export interface Store {
  /** A file's text; none when there is no such file. */
  read(scope: Scope, path: string): Promise<string | undefined>
  /** The files under a folder (`''` for the scope's top), each by its path from the scope's top, sorted. */
  list(scope: Scope, dir: string): Promise<string[]>
  /** Save files together, as given or as `update` makes them. Resolved once the files are kept. */
  save(scope: Scope, changes: Changes | Update): Promise<void>
  /** Call `onChange` with the path of each file under `path` (`''` for the whole scope) that changes, until the function it answers is called. */
  watch(scope: Scope, path: string, onChange: (path: string) => void): () => void
}

/** The changes a save makes: as given, or as `update` makes them from `files`. Every path is checked. */
export async function changesOf(changes: Changes | Update, files: ScopeFiles): Promise<Changes> {
  const made = typeof changes === 'function' ? await changes(files) : changes
  for (const path of Object.keys(made)) checkPath(path)
  return made
}

/** Whether a path is one a store takes: relative, `/`-separated, with no empty, `.` or `..` part. */
export function isStorePath(path: string): boolean {
  return path !== '' && !path.includes('\\') && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

/** The path, when a store takes it ({@link isStorePath}); `''` too with `dir`, for a scope's top. Throws for any other. */
export function checkPath(path: string, opts: { dir?: boolean } = {}): string {
  if ((opts.dir && path === '') || isStorePath(path)) return path
  throw new Error(`${JSON.stringify(path)} is no path in a store: relative, separated by /, without . or .. parts`)
}

/** Whether `path` is `dir` or a file under it; every path is under `''`. */
export function isUnder(path: string, dir: string): boolean {
  return dir === '' || path === dir || path.startsWith(`${dir}/`)
}
