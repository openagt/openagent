import { readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { checkoutRoot, nodeGitRunner, type GitRunner } from '@openagt/git'
import { BRANCHES_DIR, agentBranchName, sessionIdFromFolder, isAgentBranch, isSafeSessionId } from './names.js'

// Where each session of a project has its own folder, which holds its live record and its inbox: `.branches/agent-<id>/`.
// It is the session's checkout of the project where git-branches made one, else a plain folder (`in-folder.ts`).

/** The path an agent's worktree gets (#1580): `<repo>/.branches/<agent branch>`. */
export function worktreePath(repo: string, sessionId: string): string {
  return join(repo, BRANCHES_DIR, agentBranchName(sessionId))
}

/** One checkout on disk: where it is, and whose it is. */
export interface WorktreeDirEntry {
  path: string
  sessionId: string
}

/**
 * Lists the names of the *directories* under `path` — a symlink is not one, whatever it points
 * to. A missing or unreadable directory yields `[]`.
 */
export type DirReader = (path: string) => Promise<string[]>

async function nodeReaddir(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
}

/**
 * Every checkout directory on disk (#1580): a directory under `.branches/` named as an agent
 * branch. Only directories count — the same place holds the rename links (#1589), symlinks named
 * as agent branches too, which are views, not checkouts. Forgiving: a missing root yields nothing.
 */
export async function worktreeDirEntries(repo: string, readdir: DirReader = nodeReaddir): Promise<WorktreeDirEntry[]> {
  const root = join(repo, BRANCHES_DIR)
  const entries: WorktreeDirEntry[] = []
  for (const name of await readdir(root).catch((): string[] => [])) {
    const sessionId = sessionIdFromFolder(name)
    if (isAgentBranch(name) && isSafeSessionId(sessionId)) entries.push({ path: join(root, name), sessionId })
  }
  return entries
}

/**
 * The project a directory belongs to (#1725): the checkout whose `.branches/` holds the agent
 * checkouts. From inside an agent's checkout that is two levels up, by the layout every checkout
 * is created with; from anywhere else it is the checkout itself. Read from the layout rather than
 * from git's common dir, so a project that is itself a linked worktree, or a submodule, answers
 * with the directory the caller registered. Rejects outside a repo.
 */
export async function projectRoot(cwd: string, git: GitRunner = nodeGitRunner()): Promise<string> {
  const checkout = await checkoutRoot(cwd, git)
  const parent = dirname(checkout)
  return basename(parent) === BRANCHES_DIR ? dirname(parent) : checkout
}
