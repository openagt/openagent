import type { GitAccess } from '@openagt/git-branches/plugin'
import { addressOfRemote, repositoryAddress } from '@openagt/git'
import { PROJECTS } from './record.js'
import type { ProjectRef, Settings } from '@openagt/plugins'
import { cloneProject, type Cloned } from './clone.js'
import { REPO_FOLDERS } from './list.js'
import { thisComputersRepos } from './repos.js'

// The repos a project adds beside its own (Rom: "1 project can have multiple repos"; Settings ›
// Project): every session of the project has a copy of each in its folder, as a repo ticked in the
// launcher. What a copy is made from is a folder on this computer: here, at the run's start, each
// address the project names is found as a folder (a project's, or a repo the look through this
// computer found), or cloned into `~/projects` as a project added by its address is.
// git-branches makes the copies, beside the ones picked for the run (`ProjectsFacts.beside`).

/** What finding the folders works with; the real ones when absent. */
export interface BesideDeps {
  /** The repos on this computer, each with its origin's address when it has one. */
  found?: () => Promise<{ path: string; url?: string }[]>
  /** The address of the repository in a folder. */
  addressOf?: (dir: string) => Promise<string | undefined>
  /** Clone the repository at `address` to this computer, as the account `access` gives. */
  clone?: (address: string, access: GitAccess) => Promise<Cloned>
}

/**
 * The folders of the repos the project of a run adds beside its own, in the project's order. One
 * that is nowhere on this computer is cloned, as the run's account at its host (`env`, what its
 * account gave the run); one that cannot be refuses the run, saying which, rather than starting a
 * session without it.
 */
export async function findBeside({ id, dir }: Pick<ProjectRef, 'id' | 'dir'>, { settings, env }: { settings: Pick<Settings, 'get'>; env: Record<string, string> }, deps: BesideDeps = {}): Promise<string[]> {
  const listed = await settings.get(PROJECTS)
  const wanted = (listed.find(project => project.id === id) ?? listed.find(project => project.path === dir))?.repos ?? []
  if (wanted.length === 0) return []
  const addressOf = deps.addressOf ?? (folder => repositoryAddress(folder))
  const folders = new Map<string, string>()
  const take = (address: string | undefined, folder: string) => {
    if (address !== undefined && wanted.includes(address) && !folders.has(address)) folders.set(address, folder)
  }
  // The projects first: the folder the person added for a repository is the one they work in.
  const others = listed.filter(project => project.path !== dir)
  const addresses = await Promise.all(others.map(project => addressOf(project.path).catch(() => undefined)))
  others.forEach((project, at) => take(addresses[at], project.path))
  if (folders.size < wanted.length) {
    const found = await (deps.found ?? (() => thisComputersRepos(() => settings.get(REPO_FOLDERS)).read().then(read => read.repos)))().catch(() => [])
    for (const repo of found) if (repo.path !== dir && repo.url !== undefined) take(addressOfRemote(repo.url), repo.path)
  }
  const clone = deps.clone ?? ((address, access) => cloneProject(address, { access }))
  for (const address of wanted) {
    if (folders.has(address)) continue
    const cloned = await clone(address, { env: { ...env } })
    if (!cloned.ok) throw new Error(`${address}, a repo this project adds beside its own, could not be cloned to this computer: ${cloned.error}`)
    folders.set(address, cloned.path)
  }
  return wanted.map(address => folders.get(address)!)
}
