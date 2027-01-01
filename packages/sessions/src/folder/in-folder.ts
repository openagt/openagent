import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionsHome } from '@openagt/local-data'
import { nodeGitRunner, excludeFromGit, type GitRunner, parsePorcelain } from '@openagt/git'
import { BRANCHES_DIR, isSafeSessionId } from './names.js'
import { dropScratch } from './scratch.js'
import { worktreeDirEntries, worktreePath } from './own-folder.js'

// A session that works in the project's own folder (`GitBranchesOptions.worksIn`), as the person's own
// coding agent started there would: on the branch the folder has out, beside their uncommitted
// edits. Nothing of the session's is put among the project's files. What a session keeps in its checkout
// (its live record, its inbox, the links to its skills) is in a folder of its own instead, where
// its checkout would be: `.branches/agent-<id>/`, a plain folder that is no git worktree, hidden
// from git with the checkouts. So every reader finds it where it finds any session's, two sessions in one
// project's folder never share an inbox, and whatever removes a session removes that folder: nothing
// here, and nothing that acts on a session's checkout, ever removes, resets or cleans the project's.
//
// git cannot tell the session's changes from the person's. What the session changed is read by the files
// uncommitted in the folder, each by its size and its time: as each leg of the session starts
// (`AT_START`), and as it ends, the files that differ kept as the session's (`CHANGED`). Its own are
// those of them still uncommitted; the person's edits made while it works count as its own too.

/** The mark a session's own folder holds when the session works in the project's: the pid of its process while it works, nothing once it does not. */
const MARK = '.in-project-folder'

/** What the folder held uncommitted as the session's leg began, each path with its stamp. */
const AT_START = '.folder-at-start.json'
/** The paths the session's ended legs changed. */
const CHANGED = '.changed-in-folder.json'

/** A file uncommitted in the folder, by its size and its time, `null` for one deleted; a path with none is as committed. */
type Stamps = Record<string, string | null>

/** The own folder of the session `id`, made, its process `pid` marked as working in the project's folder, and what the folder holds uncommitted noted. */
export async function openInFolder(repo: string, id: string, git: GitRunner = nodeGitRunner(), pid: number = process.pid): Promise<string> {
  if (!isSafeSessionId(id)) throw new Error(`unsafe session id: ${id}`)
  const own = worktreePath(repo, id)
  if (await exists(join(own, '.git'))) throw new Error(`the session ${id} has a checkout of its own: it does not work in the project's folder`)
  await excludeFromGit(repo, `/${BRANCHES_DIR}`, undefined, git).catch(() => {})
  await mkdir(own, { recursive: true })
  await writeFile(join(own, MARK), String(pid))
  await writeFile(join(own, AT_START), JSON.stringify(await stampsOf(repo, git))).catch(() => {})
  return own
}

/** The session `id` stopped working in the project's folder, for now, what it changed there kept: its own folder stays, for its next message. */
export async function leaveFolder(repo: string, id: string, git: GitRunner = nodeGitRunner()): Promise<void> {
  if (!(await isInFolder(repo, id))) return
  const own = worktreePath(repo, id)
  const changed = await changedSoFar(repo, own, git).catch((): string[] => [])
  await writeFile(join(own, CHANGED), JSON.stringify(changed))
  await rm(join(own, AT_START), { force: true })
  await writeFile(join(own, MARK), '')
}

/** The files the session `id` changed in the project's folder that are uncommitted there now, by path; none for a session that works elsewhere. */
export async function changedInFolder(repo: string, id: string, git: GitRunner = nodeGitRunner()): Promise<string[]> {
  if (!(await isInFolder(repo, id))) return []
  const [now, changed] = await Promise.all([stampsOf(repo, git), changedSoFar(repo, worktreePath(repo, id), git)])
  return changed.filter(path => path in now).sort()
}

/** The paths the session's ended legs changed, and those its leg under way changed so far. */
async function changedSoFar(repo: string, own: string, git: GitRunner): Promise<string[]> {
  const [ended, atStart] = await Promise.all([readJson<string[]>(join(own, CHANGED)), readJson<Stamps>(join(own, AT_START))])
  const now = atStart !== undefined ? await stampsOf(repo, git) : {}
  const differ = atStart !== undefined ? [...new Set([...Object.keys(atStart), ...Object.keys(now)])].filter(path => (atStart[path] ?? 'committed') !== (now[path] ?? 'committed')) : []
  return [...new Set([...(ended ?? []), ...differ])]
}

/** What the folder holds uncommitted, each file by its size and its time. */
async function stampsOf(repo: string, git: GitRunner): Promise<Stamps> {
  const paths = parsePorcelain(await git(['status', '--porcelain', '--untracked-files=all'], repo))
  const stamps = await Promise.all(paths.map(path => stat(join(repo, path)).then(found => `${found.size}:${found.mtimeMs}`, () => null)))
  return Object.fromEntries(paths.map((path, at) => [path, stamps[at] ?? null]))
}

async function readJson<T>(path: string): Promise<T | undefined> {
  return readFile(path, 'utf8').then(text => JSON.parse(text) as T, () => undefined)
}

/** Whether the session `id` works in the project's folder, by its own folder: marked so, and no git worktree. */
export async function isInFolder(repo: string, id: string): Promise<boolean> {
  if (!isSafeSessionId(id)) return false
  const own = worktreePath(repo, id)
  return (await exists(join(own, MARK))) && !(await exists(join(own, '.git')))
}

/** The sessions at work in the project's folder now, by id: the ones whose process is alive, `but` aside. */
export async function workingInFolder(repo: string, but?: string, isAlive: (pid: number) => boolean = pidAlive): Promise<string[]> {
  const entries = (await worktreeDirEntries(repo)).filter(entry => entry.sessionId !== but)
  const pids = await Promise.all(entries.map(entry => readFile(join(entry.path, MARK), 'utf8').then(Number, () => 0)))
  return entries.flatMap((entry, at) => (Number.isSafeInteger(pids[at]) && pids[at]! > 0 && isAlive(pids[at]!) ? [entry.sessionId] : []))
}

/**
 * The own folder of a session that works in the project's, gone, and its scratch folder with it, as
 * with a checkout (`how`, {@link dropScratch}). Whether there was one: any other folder, a checkout
 * among them, is left alone. The project's folder is not touched.
 */
export async function dropInFolder(repo: string, id: string, how: 'unused' | 'all'): Promise<boolean> {
  if (!(await isInFolder(repo, id))) return false
  await rm(worktreePath(repo, id), { recursive: true, force: true })
  await dropScratch(sessionsHome(), id, how, { repo })
  return true
}

function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false)
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // Alive, under another user.
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}
