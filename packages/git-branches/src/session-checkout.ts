import { basename } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import type { GitRunner } from '@openagt/git'
import { agentBranchName, sessionIdFromFolder, worktreePath } from '@openagt/sessions/folder'
import { discardWorktree, reclaimWorktree, type ReclaimOutcome } from './reclaim.js'

// One agent's checkout, by the session's id: reclaimed or dropped, as the command line's `remove`
// and `prune` do it, the session menu's Remove worktree (`server.ts`), and a project removed with
// its files (`cleanup.ts`).

/** A refusal `remove` and `prune` can add to the reclaim rule's own: there is no such checkout. */
export type RemoveRefusal = { ok: false; reason: 'no-checkout'; sessionId: string }

/**
 * The directory of agent `sessionId`'s checkout, as it really is; none when there is no such
 * directory. The argument may be the session name a rename link carries rather than the id: the
 * link leads to the checkout itself.
 */
export async function checkoutDir(repo: string, sessionId: string): Promise<string | undefined> {
  const path = worktreePath(repo, sessionId)
  return (await stat(path).then(s => s.isDirectory(), () => false)) ? realpath(path) : undefined
}

/**
 * One agent's checkout under the reclaim rule; a missing checkout is its own refusal. The birth
 * branch is read off the checkout's own directory, never off the argument (#1757): a link's
 * name is the branch the agent chose, and that one is not the birth branch.
 */
export async function reclaimSession(repo: string, sessionId: string, git: GitRunner, from?: string): Promise<ReclaimOutcome | RemoveRefusal> {
  const checkout = await checkoutDir(repo, sessionId)
  if (checkout === undefined) return { ok: false, reason: 'no-checkout', sessionId }
  return reclaimWorktree(repo, checkout, { birthBranch: agentBranchName(sessionIdFromFolder(basename(checkout))), ...(from !== undefined ? { from } : {}), git })
}

/** One agent's checkout dropped whatever it holds; a missing checkout is its own refusal. */
export async function discardSession(repo: string, sessionId: string, git: GitRunner): Promise<ReclaimOutcome | RemoveRefusal> {
  const checkout = await checkoutDir(repo, sessionId)
  if (checkout === undefined) return { ok: false, reason: 'no-checkout', sessionId }
  return discardWorktree(repo, checkout, { git })
}

/** Why a checkout stayed, as one line for a person. */
export function reclaimRefusalLine(sessionId: string, outcome: Extract<ReclaimOutcome, { ok: false }> | RemoveRefusal): string {
  switch (outcome.reason) {
    case 'no-checkout':
      return `no checkout for agent ${sessionId}`
    case 'not-a-worktree':
      return `agent ${sessionId}'s directory is not a git worktree; left alone`
    case 'no-branch':
      return `agent ${sessionId}'s checkout is on no branch; kept`
    case 'dirty':
      return `${outcome.branch} has uncommitted work; the checkout was kept`
    case 'holds-work':
      return `${outcome.branch} holds work that is not merged; the checkout was kept`
    case 'next-message':
      return `${outcome.branch} holds nothing yet; the checkout was kept for its session's next message`
  }
}
