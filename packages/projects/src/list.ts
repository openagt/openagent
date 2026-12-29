import { isAbsolute, resolve } from 'node:path'
import { stat } from 'node:fs/promises'
import { projectId } from './project-id.js'
import { defineSetting, type ProjectRef, type Settings } from '@openagt/hooks'
import { isProjectColor, isProjectLogo, projectDescriptionOf, projectLabelOf, PROJECTS, type ProjectRecord } from './record.js'
import { PROJECT_DESCRIPTION_MAX, PROJECT_LABEL_MAX, PROJECT_LOGO_MAX, PROJECT_REPOS_MAX, type ProjectColor } from './look.js'
import { projectNameOf, repositoryAddress, typedRepository } from '@openagt/git'

// The list of projects on this computer (#390, #2394): the PROJECTS setting of the catalog, which
// only this module writes and the shell reads, for its sidebar, its routes and every read that
// finds a project's folder by its id. Each write reads the list as the store has it then, so a
// project added while another is removed keeps both changes.

/**
 * The folders the person added to look for repos in, beside the home folder (`repos.ts`), each
 * absolute and listed once. This module's alone: Settings › Repos shows and changes it.
 */
export const REPO_FOLDERS = defineSetting<string[]>({
  key: 'projects.folders',
  scope: 'computer',
  default: [],
  parse: value => (Array.isArray(value) ? [...new Set(value.filter((folder): folder is string => typeof folder === 'string' && isAbsolute(folder)))].slice(0, MAX_REPO_FOLDERS) : undefined),
})

/** The cap on added repo folders, so a hand-edited file cannot make a crawl of everything. */
export const MAX_REPO_FOLDERS = 50

/** Writes of the list one at a time in this process: each reads the list, changes it and saves it back. */
let writes: Promise<unknown> = Promise.resolve()

function oneAtATime<T>(write: () => Promise<T>): Promise<T> {
  const result = writes.then(write)
  // A failed write must not stop the next; its caller still gets the error.
  writes = result.catch(() => {})
  return result
}

/**
 * Put the folder at `path` on the list. Idempotent by its resolved path: a folder on the list
 * already answers its record as it is (`addedAt` stays), with `added` false.
 */
export function listProject(settings: Settings, path: string, addedAt: string): Promise<{ record: ProjectRecord; added: boolean }> {
  return oneAtATime(async () => {
    const absolute = resolve(path)
    const listed = await settings.get(PROJECTS)
    const there = listed.find(project => resolve(project.path) === absolute)
    if (there) return { record: there, added: false }
    const record: ProjectRecord = { id: projectId(absolute), path: absolute, addedAt }
    await settings.set(PROJECTS, [...listed, record])
    return { record, added: true }
  })
}

/** Take the project `id` off the list: its record, or nothing when no project has that id. Nothing in its folder is touched. */
export function unlistProject(settings: Settings, id: string): Promise<ProjectRecord | undefined> {
  return oneAtATime(async () => {
    const listed = await settings.get(PROJECTS)
    const record = listed.find(project => project.id === id)
    if (record) await settings.set(PROJECTS, listed.filter(project => project.id !== id))
    return record
  })
}

/** What the person gives a project, in Settings › Project: each part named changes, `null` takes it off; a part not named stays. */
export interface ProjectIdentity {
  label?: string | null
  /** What the project is, in the person's words: the Overview's Projects card says it. */
  description?: string | null
  color?: ProjectColor | null
  logo?: string | null
  /** The repos added beside the project's own, by their addresses (`github.com/vikejs/vike`), in their order: the whole list. */
  repos?: string[]
}

/** How a change of a project went: its record as it is now, or why nothing changed. */
export type IdentityChanged = { ok: true; record: ProjectRecord } | { ok: false; error: string }

/**
 * Change what the person gives the project `id`: its name, its description, its mark's colour and picture, the
 * repos added beside its own. Each part is checked as {@link PROJECTS} reads it, and a part that
 * is not one refuses the whole change, saying why. A repo given as it was typed
 * (`https://github.com/vikejs/vike.git`) is kept by its address; one given twice counts once, and
 * the project's own (`own`, its repository's address) is never one beside it.
 */
export function changeProject(settings: Settings, id: string, change: ProjectIdentity, own?: string): Promise<IdentityChanged> {
  return oneAtATime(async () => {
    const listed = await settings.get(PROJECTS)
    const record = listed.find(project => project.id === id)
    if (!record) return { ok: false, error: 'There is no such project on this computer.' }
    const next: ProjectRecord = { ...record }
    if (change.label !== undefined) {
      // An empty name gives it back its repository's.
      const cleared = change.label === null || (typeof change.label === 'string' && change.label.trim() === '')
      const label = cleared ? undefined : projectLabelOf(change.label)
      if (!cleared && label === undefined) return { ok: false, error: `A project's name is one line of at most ${PROJECT_LABEL_MAX} characters.` }
      if (label === undefined) delete next.label
      else next.label = label
    }
    if (change.description !== undefined) {
      // An empty one gives the card back what it reads in the project's folder.
      const cleared = change.description === null || (typeof change.description === 'string' && change.description.trim() === '')
      const description = cleared ? undefined : projectDescriptionOf(change.description)
      if (!cleared && description === undefined) return { ok: false, error: `A project's description is at most ${PROJECT_DESCRIPTION_MAX} characters.` }
      if (description === undefined) delete next.description
      else next.description = description
    }
    if (change.color !== undefined) {
      if (change.color !== null && !isProjectColor(change.color)) return { ok: false, error: 'That colour is not one of the colours offered.' }
      if (change.color === null) delete next.color
      else next.color = change.color
    }
    if (change.logo !== undefined) {
      if (change.logo !== null && !isProjectLogo(change.logo)) return { ok: false, error: `A project's picture is a PNG or WebP of at most ${PROJECT_LOGO_MAX / 1024} KB.` }
      if (change.logo === null) delete next.logo
      else next.logo = change.logo
    }
    if (change.repos !== undefined) {
      if (!Array.isArray(change.repos)) return { ok: false, error: 'The repos are a list of addresses.' }
      const addresses: string[] = []
      for (const typed of change.repos) {
        const address = typeof typed === 'string' ? typedRepository(typed)?.address : undefined
        if (address === undefined) return { ok: false, error: `"${String(typed).slice(0, 80)}" is not a repository's address. One looks like github.com/you/project.` }
        if (address !== own && !addresses.includes(address)) addresses.push(address)
      }
      if (addresses.length > PROJECT_REPOS_MAX) return { ok: false, error: `A project adds at most ${PROJECT_REPOS_MAX} repos beside its own.` }
      if (addresses.length === 0) delete next.repos
      else next.repos = addresses
    }
    await settings.set(PROJECTS, listed.map(project => (project.id === id ? next : project)))
    return { ok: true, record: next }
  })
}

/** Add a folder to look for repos in, by its absolute path; one already there, or one past the cap, is not added. */
export function addRepoFolder(settings: Settings, folder: string): Promise<void> {
  return oneAtATime(async () => {
    const absolute = resolve(folder)
    const folders = await settings.get(REPO_FOLDERS)
    if (folders.includes(absolute) || folders.length >= MAX_REPO_FOLDERS) return
    await settings.set(REPO_FOLDERS, [...folders, absolute])
  })
}

/** Stop looking for repos in a folder the person added; one not there changes nothing. */
export function removeRepoFolder(settings: Settings, folder: string): Promise<void> {
  return oneAtATime(async () => {
    const folders = await settings.get(REPO_FOLDERS)
    if (folders.includes(folder)) await settings.set(REPO_FOLDERS, folders.filter(one => one !== folder))
  })
}

/** Whether `path` is a folder on this computer. */
export async function isFolder(path: string): Promise<boolean> {
  return stat(path).then(s => s.isDirectory(), () => false)
}

/** The project at `dir`, as a module is given it: its name and its repository's address read off its clone. */
export async function projectRefAt(id: string, dir: string): Promise<ProjectRef> {
  const remote = await repositoryAddress(dir)
  return { id, name: await projectNameOf(dir), dir, ...(remote !== undefined ? { remote } : {}) }
}
