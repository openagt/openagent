import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gitAccountsOf } from '@openagt/git/plugin'
import { addressOfRemote, nodeGitRunner, repositoryAddress } from '@openagt/git'
import { anyOwner } from '@openagt/team'
import { PROJECTS } from '@openagt/plugins'
import { copiesSize, type CopiesSize } from '@openagt/sessions/folder'
import { addFolder, type AddResult } from './add.js'
import { cloneProject, typedAddress } from './clone.js'
import { addRepoFolder, changeProject, isFolder, REPO_FOLDERS, removeRepoFolder, type ProjectIdentity } from './list.js'
import { removeListed, type RemoveResult } from './remove.js'
import { thisComputersRepos, type FoundRepo } from './repos.js'
import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'
import { describedIn, type ReadDescription } from './about.js'
import { browseFolder as browse, expandHome, type Browsed } from './browse-folder.js'
import { picturesFor, type FoundPicture } from './find-picture.js'

// `projects`'s server part (`@openagt/ui/rpc`), this computer's: what the picker, Add
// project, Remove project, Settings › Repos and Settings › Project call, at `/_rpc/@openagt/projects/<name>`. Each
// changes the list through the settings it is handed, and tells the other modules through the
// app's lifecycle it is handed (`host.lifecycle`).

/** How long a call waits for what a clone takes longer to give: past it, the call answers `waiting`, and is asked again. */
export const WAIT_MS = 15_000

/** What a call that waits on a clone answers before it is done: ask again. */
export type Waiting = { waiting: true }

/** How long an answer nobody took is kept: a page asks again at once, a closed one never. */
const KEPT_MS = 10_000

/** The answers on their way, by what they answer: a second ask joins the first. Kept until a call took the answer, {@link KEPT_MS} at most. */
const onTheirWay = new Map<string, Promise<unknown>>()

/**
 * The answer to `key`, once `start` gave it, or {@link Waiting} after {@link WAIT_MS}: a call is
 * answered within the time a call may take, and the work goes on behind it, for the next ask to
 * take. The work is started once, whoever asks.
 */
async function answerOf<T>(key: string, start: () => Promise<T>, waitMs: number): Promise<T | Waiting> {
  let work = onTheirWay.get(key) as Promise<T> | undefined
  if (!work) {
    const started = (work = start())
    onTheirWay.set(key, started)
    const forget = (): void => void (onTheirWay.get(key) === started && onTheirWay.delete(key))
    // A later ask starts anew, and is not given what a page closed meanwhile never took, nor a failure again.
    started.then(() => setTimeout(forget, KEPT_MS).unref(), forget)
  }
  let timer: NodeJS.Timeout | undefined
  const waited = new Promise<Waiting>(resolve => (timer = setTimeout(() => resolve({ waiting: true }), waitMs)))
  const answer = await Promise.race([work.then(value => ({ value })), waited]).finally(() => clearTimeout(timer))
  if ('waiting' in answer) return answer
  onTheirWay.delete(key)
  return answer.value
}

/** Add a folder as a project; the agents' records stay on this computer, the project's Agent data page shares them later. */
export const addProject = act(async (host: RpcComputerHost, { path }: { path: string }): Promise<AddResult> => {
  const trimmed = typeof path === 'string' ? path.trim() : ''
  if (!trimmed) return { ok: false, error: 'a project path is required' }
  return addFolder(host, trimmed)
})

/**
 * The folders in a folder of this computer, for the dashboard's own folder browser (#2818): Add a
 * project's "Folder on this computer", and "Search another folder…". `~` is the home folder.
 */
export const browseFolder = read(async (_host: RpcComputerHost, { path }: { path: string }): Promise<Browsed> => browse(path))

/**
 * Add a project by its repository's address, for a computer that does not have its folder: the
 * repository is cloned into `~/projects` (`clone.ts` says the folder) as the account a module gives
 * for its host (`GitPlugin`), and that folder is then added as {@link addProject} adds one. A
 * folder already there with this repository in it is added as it is. The clone is the module's own work,
 * which goes on behind a call that answers `waiting`; the answer says where the project is.
 */
export const addFromAddress = act(async (host: RpcComputerHost, { address, waitMs = WAIT_MS }: { address: string; waitMs?: number }): Promise<AddResult | Waiting> => {
  const typed = typeof address === 'string' ? address : ''
  const target = typedAddress(typed)
  if (!target.ok) return target
  return answerOf(`clone ${target.address}`, async (): Promise<AddResult> => {
    const access = await gitAccountsOf(host.plugins).git(`https://${target.address}`)
    const cloned = await cloneProject(typed, access ? { access } : {})
    if (!cloned.ok) return cloned
    return addFolder(host, cloned.path)
  }, waitMs)
})

/** What a new project's name may be: a folder's name, letters, digits, dots, dashes and underscores, not starting with a dot. */
const PROJECT_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/

/**
 * Start a project from a name: an empty folder `~/projects/<name>`, where a project added by its
 * address is cloned, made a repository with its first commit, and added as {@link addProject} adds
 * one. A folder already there is not touched: the answer says so.
 */
export const newProject = act(async (host: RpcComputerHost, { name }: { name: string }): Promise<AddResult> => {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (!PROJECT_NAME.test(trimmed)) return { ok: false, error: 'Use only letters, digits, dots, dashes and underscores, at most 100, and no dot at the start.' }
  const path = join(homedir(), 'projects', trimmed)
  if (await isFolder(path)) return { ok: false, error: `A folder is already at ${path}: add it with "Folder on this computer".` }
  await mkdir(path, { recursive: true })
  // A repository of its own, also in a home folder that is one (a person's dotfiles): in that one, it would pass for a project already.
  await nodeGitRunner()(['init', '-b', 'main'], path)
  return addFolder(host, path)
})

/**
 * Remove a project from the list: nothing in its folder is deleted unless `files` is true, and then
 * the answer says what went and what stayed. Addressed by id and not by path, so a project whose
 * folder is gone can still be removed.
 */
export const removeProject = act(async (host: RpcComputerHost, { projectId, files }: { projectId: string; files?: boolean }): Promise<RemoveResult> => {
  if (typeof projectId !== 'string' || !projectId) return { ok: false, error: 'a project id is required' }
  return removeListed(host, projectId, files === true)
})

/** Whether the caller may change a project's name, description, logo and repos: an owner, or anyone with Team mode off. */
const mayChange = (host: RpcComputerHost): boolean => host.caller === undefined || host.caller.owner

/** Settings › Project: whether the person may change what it shows, or only see it. */
export const identityRights = read(async (host: RpcComputerHost, _input: object): Promise<{ mayChange: boolean }> => ({ mayChange: mayChange(host) }))

/**
 * Settings › Project: change a project's name, its description, its mark's colour and picture, and the repos added
 * beside its own in every session of it (each part named changes, `null` removes it). Only an
 * owner, on a computer shared by a team: a project is the computer's, every teammate's.
 */
export const changeIdentity = act(async (host: RpcComputerHost, { projectId, ...change }: { projectId: string } & ProjectIdentity): Promise<{ ok: true } | { ok: false; error: string }> => {
  if (!mayChange(host)) return { ok: false, error: `Only ${anyOwner(host.caller?.owners ?? [])} changes a project's name, description, logo and repos.` }
  if (typeof projectId !== 'string' || !projectId) return { ok: false, error: 'a project id is required' }
  const record = (await host.settings.get(PROJECTS)).find(project => project.id === projectId)
  const own = record && (await repositoryAddress(record.path).catch(() => undefined))
  const changed = await changeProject(host.settings, projectId, change, own)
  return changed.ok ? { ok: true } : changed
})

/**
 * Settings › Project › Logo's "Automatically find": the pictures that may be the project's mark, best
 * first, its own icons in its folder, then its GitHub owner's picture. The browser draws the first it
 * can, and saves it as a picked one (`changeIdentity`).
 */
export const findPictures = read(async (host: RpcComputerHost, { projectId }: { projectId: string }): Promise<{ pictures: FoundPicture[] }> => {
  const record = (await host.settings.get(PROJECTS)).find(project => project.id === projectId)
  if (!record) return { pictures: [] }
  return { pictures: await picturesFor(record.path, await repositoryAddress(record.path).catch(() => undefined)) }
})

/**
 * The Overview's Projects card, and Settings › Project's description as it stands empty: what each
 * project named is, as its own folder says (its README, else its manifest), by its id. Read for
 * every project named, whether the person wrote one of their own or not; a project not on the list,
 * or whose folder says nothing or cannot be read, has none.
 */
export const about = read(async (host: RpcComputerHost, { projectIds }: { projectIds: string[] }): Promise<{ about: Record<string, ReadDescription> }> => {
  const wanted = new Set(Array.isArray(projectIds) ? projectIds.filter(id => typeof id === 'string') : [])
  const records = (await host.settings.get(PROJECTS)).filter(project => wanted.has(project.id))
  const described = await Promise.all(records.map(async project => [project.id, await describedIn(project.path)] as const))
  return { about: Object.fromEntries(described.filter((one): one is readonly [string, ReadDescription] => one[1] !== undefined)) }
})

/** How many copies the sessions of each project named have, and the disk they take, by its id (#2608): a project not on the list has none. */
export const copies = read(async (host: RpcComputerHost, { projectIds }: { projectIds: string[] }): Promise<{ copies: Record<string, CopiesSize> }> => {
  const wanted = new Set(Array.isArray(projectIds) ? projectIds.filter(id => typeof id === 'string') : [])
  const records = (await host.settings.get(PROJECTS)).filter(project => wanted.has(project.id))
  return { copies: Object.fromEntries(await Promise.all(records.map(async project => [project.id, await copiesSize(project.path)] as const))) }
})

/** The repos on this computer that are not projects yet. */
export interface ReposRead {
  repos: FoundRepo[]
  /** The look through this computer was cut short, and one with more time is on its way: the picker asks again shortly. */
  loading: boolean
  /** The addresses of the projects' repositories (`github.com/me/shop`): the picker leaves a module's repo that is one of them out. */
  projects: string[]
}

/**
 * The repos a new session can start in besides the projects (Rom's "a project is a sticky repo"):
 * every repository the crawl found on this computer, less those that are projects already. The
 * kept list, so the picker opens at once; an old one is crawled again behind it.
 */
export const repos = read(async (host: RpcComputerHost, _input: object): Promise<ReposRead> => {
  const [found, projects] = await Promise.all([thisComputersRepos(() => host.settings.get(REPO_FOLDERS)).read(), host.settings.get(PROJECTS)])
  const pinned = new Set(projects.map(project => project.path))
  const addresses = await Promise.all(projects.map(project => repositoryAddress(project.path).catch(() => undefined)))
  return {
    repos: found.repos.filter(repo => !pinned.has(repo.path)),
    loading: found.looking,
    projects: [...new Set([...addresses, ...found.repos.map(repo => (repo.url ? addressOfRemote(repo.url) : undefined))].filter((one): one is string => one !== undefined))],
  }
})

/** Settings › Repos: the folders the person added, looked in beside the home folder. */
export const repoFolders = read(async (host: RpcComputerHost, _input: object): Promise<{ folders: string[] }> => ({ folders: await host.settings.get(REPO_FOLDERS) }))

/**
 * "Search another folder…": the folder picked in the dashboard's folder browser joins those the
 * crawl looks in, which then runs again before the answer.
 */
export const addFolderToSearch = act(async (host: RpcComputerHost, { folder }: { folder: string }): Promise<{ ok: true } | { ok: false; error: string }> => {
  if (typeof folder !== 'string' || !folder.trim()) return { ok: false, error: 'no folder named' }
  const abs = expandHome(folder)
  if (!(await isFolder(abs))) return { ok: false, error: `There is no folder at ${abs}.` }
  await addRepoFolder(host.settings, abs)
  await thisComputersRepos(() => host.settings.get(REPO_FOLDERS)).refresh()
  return { ok: true }
})

/** Stop looking for repos in a folder the person added. */
export const removeFolderToSearch = act(async (host: RpcComputerHost, { folder }: { folder: string }): Promise<{ ok: true } | { ok: false; error: string }> => {
  if (typeof folder !== 'string') return { ok: false, error: 'no folder named' }
  await removeRepoFolder(host.settings, folder)
  await thisComputersRepos(() => host.settings.get(REPO_FOLDERS)).refresh()
  return { ok: true }
})
