import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionsHome, type GitRunner } from '@openagt/hooks'
import { BRANCHES_DIR, isSafeAgentId } from './branch-names.js'
import { nodeGitRunner } from './git.js'
import { excludeFromGit } from './git-exclude.js'
import { dropScratch } from './scratch.js'
import { worktreeDirEntries, worktreePath } from './worktree.js'

// A run that works in the project's own folder (`GitBranchesOptions.worksIn`), as the person's own
// coding agent started there would: on the branch the folder has out, beside their uncommitted
// edits. Nothing of the run's is put among the project's files. What a run keeps in its checkout
// (its live record, its inbox, the links to its skills) is in a folder of its own instead, where
// its checkout would be: `.branches/agent-<id>/`, a plain folder that is no git worktree, hidden
// from git with the checkouts. So every reader finds it where it finds any run's, two runs in one
// project's folder never share an inbox, and whatever removes a run removes that folder: nothing
// here, and nothing that acts on a run's checkout, ever removes, resets or cleans the project's.

/** The mark a run's own folder holds when the run works in the project's: the pid of its process while it works, nothing once it does not. */
const MARK = '.in-project-folder'

/** The own folder of the run `id`, made, its process `pid` marked as working in the project's folder. */
export async function openInFolder(repo: string, id: string, git: GitRunner = nodeGitRunner(), pid: number = process.pid): Promise<string> {
  if (!isSafeAgentId(id)) throw new Error(`unsafe agent id: ${id}`)
  const own = worktreePath(repo, id)
  if (await exists(join(own, '.git'))) throw new Error(`the session ${id} has a checkout of its own: it does not work in the project's folder`)
  await excludeFromGit(repo, `/${BRANCHES_DIR}`, undefined, git).catch(() => {})
  await mkdir(own, { recursive: true })
  await writeFile(join(own, MARK), String(pid))
  return own
}

/** The run `id` stopped working in the project's folder, for now: its own folder stays, for its next message. */
export async function leaveFolder(repo: string, id: string): Promise<void> {
  if (await isInFolder(repo, id)) await writeFile(join(worktreePath(repo, id), MARK), '')
}

/** Whether the run `id` works in the project's folder, by its own folder: marked so, and no git worktree. */
export async function isInFolder(repo: string, id: string): Promise<boolean> {
  if (!isSafeAgentId(id)) return false
  const own = worktreePath(repo, id)
  return (await exists(join(own, MARK))) && !(await exists(join(own, '.git')))
}

/** The runs at work in the project's folder now, by id: the ones whose process is alive, `but` aside. */
export async function workingInFolder(repo: string, but?: string, isAlive: (pid: number) => boolean = pidAlive): Promise<string[]> {
  const entries = (await worktreeDirEntries(repo)).filter(entry => entry.agentId !== but)
  const pids = await Promise.all(entries.map(entry => readFile(join(entry.path, MARK), 'utf8').then(Number, () => 0)))
  return entries.flatMap((entry, at) => (Number.isSafeInteger(pids[at]) && pids[at]! > 0 && isAlive(pids[at]!) ? [entry.agentId] : []))
}

/**
 * The own folder of a run that works in the project's, gone, and its scratch folder with it, as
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
