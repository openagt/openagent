import { basename } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import type { GitRunner } from '@openagt/git'
import { agentBranchName, sessionIdFromFolder, copyPath } from '@openagt/sessions/folder'
import { discardWorktree, reclaimWorktree, type ReclaimOutcome } from './reclaim.js'

// One session's copy, by the session's id: reclaimed or dropped, as the command line's `remove`
// and `prune` do it, the session menu's Remove session's folder (`server.ts`), and a project removed with
// its files (`cleanup.ts`).

/** A refusal `remove` and `prune` can add to the reclaim rule's own: there is no such copy. */
export type RemoveRefusal = { ok: false; reason: 'no-copy'; sessionId: string }

/**
 * The directory of session `sessionId`'s copy, as it really is; none when there is no such
 * directory. The argument may be the session name a rename link carries rather than the id: the
 * link leads to the copy itself.
 */
export async function realCopyPath(repo: string, sessionId: string): Promise<string | undefined> {
  const path = copyPath(repo, sessionId)
  return (await stat(path).then(s => s.isDirectory(), () => false)) ? realpath(path) : undefined
}

/**
 * One session's copy under the reclaim rule; a missing copy is its own refusal. The birth
 * branch is read off the copy's own directory, never off the argument (#1757): a link's
 * name is the branch the agent chose, and that one is not the birth branch.
 */
export async function reclaimSession(repo: string, sessionId: string, git: GitRunner, from?: string): Promise<ReclaimOutcome | RemoveRefusal> {
  const copy = await realCopyPath(repo, sessionId)
  if (copy === undefined) return { ok: false, reason: 'no-copy', sessionId }
  return reclaimWorktree(repo, copy, { birthBranch: agentBranchName(sessionIdFromFolder(basename(copy))), ...(from !== undefined ? { from } : {}), git })
}

/** One session's copy dropped whatever it holds; a missing copy is its own refusal. */
export async function discardSession(repo: string, sessionId: string, git: GitRunner): Promise<ReclaimOutcome | RemoveRefusal> {
  const copy = await realCopyPath(repo, sessionId)
  if (copy === undefined) return { ok: false, reason: 'no-copy', sessionId }
  return discardWorktree(repo, copy, { git })
}

/** Why a copy stayed, as one line for a person. */
export function reclaimRefusalLine(sessionId: string, outcome: Extract<ReclaimOutcome, { ok: false }> | RemoveRefusal): string {
  switch (outcome.reason) {
    case 'no-copy':
      return `no folder for session ${sessionId}`
    case 'not-a-worktree':
      return `session ${sessionId}'s folder is not a git worktree; left alone`
    case 'no-branch':
      return `session ${sessionId}'s folder is on no branch; kept`
    case 'dirty':
      return `${outcome.branch} has uncommitted work; the folder was kept`
    case 'holds-work':
      return `${outcome.branch} holds work that is not merged; the folder was kept`
    case 'next-message':
      return `${outcome.branch} holds nothing yet; the folder was kept for its session's next message`
  }
}
