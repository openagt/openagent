import { projectSessions } from '@openagt/sessions'
import { sessionCopies } from '@openagt/git-branches'
import { read, type RpcHost } from '@openagt/ui/rpc'
import { readFileStatuses, type FileGitStatus } from './status.js'
import { CONTEXT_LINES } from './context-lines.js'
import { WHOLE_FILE, readFileChanges, readFileDiff, type FileChange, type FileDiff } from './diff.js'
import { checkoutBranch, defaultBranchName, pendingChanges, readAgentChanges, resolveCopyWork, readAgentCommitChanges, readAgentCommitFileDiff, readAgentCommits, readAgentFileDiff, resolveAgentWork, type AgentChanges, type AgentCommit, type FileMark } from './session.js'

// The Changes module's server part: the functions its browser part calls (`@openagt/ui/rpc`),
// all reads. One about a session takes the session's id (`agentId`) and reads wherever the session's work is
// now (`session.ts`); one without it is about the project's own folder. What a caller sends is checked
// here, whatever its type says: it comes from a page. A read about a session may name one of its
// copies of other repositories (`repo`): it reads that copy's folder instead (`resolveCopyWork`).

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

/** Where the work a call asks about is: the session's own, or its copy `repo`'s, in the session's folder. */
const workOf = (host: RpcHost, agentId: string, repo: unknown) => {
  const copy = text(repo)
  return copy !== undefined ? resolveCopyWork(agentId, copy) : resolveAgentWork(host, agentId)
}

/** What a session changed, and the branches it is between: the one it is measured from, and its own. */
export type SessionChanges = AgentChanges & { from?: string; to?: string }

/** What is changed in the project's own folder and not committed. */
export const project = read(async (host: RpcHost, _input: object): Promise<Record<string, FileMark>> => pendingChanges(host.root))

/**
 * What a session changed, wherever its work is now, and between which branches: the one its record
 * says it started from, else the default branch; and the one its record names, else the one its
 * checkout has out.
 */
export const session = read(async (host: RpcHost, input: { agentId: string; repo?: string }): Promise<SessionChanges> => {
  const agentId = text(input.agentId)
  if (agentId === undefined) return { source: 'gone' }
  try {
    const repo = text(input.repo)
    if (repo !== undefined) {
      // A copy of another repository: measured from the commit it was made at, on its own branch.
      const at = await resolveCopyWork(agentId, repo)
      const changes = await readAgentChanges(host.root, at)
      if (!('changes' in changes) || at.source !== 'checkout') return changes
      const [from, to] = await Promise.all([defaultBranchName(at.path), checkoutBranch(at.path)])
      return { ...changes, ...(from ? { from } : {}), ...(to ? { to } : {}) }
    }
    const [found, at] = await Promise.all([projectSessions(host).sessions({ ids: [agentId] }).then(([session]) => session, () => undefined), resolveAgentWork(host, agentId)])
    const changes = await readAgentChanges(host.root, at)
    if (!('changes' in changes)) return changes
    // The project's own folder is shown against its last commit, so between no two branches.
    if (changes.source === 'folder') return changes
    const [from, to] = await Promise.all([
      found?.base?.replace(/^origin\//, '') ?? defaultBranchName(host.root),
      found?.branch ?? (at.source === 'checkout' ? checkoutBranch(at.path) : at.source === 'branch' ? at.branch : undefined),
    ])
    return { ...changes, ...(from ? { from } : {}), ...(to ? { to } : {}) }
  } catch {
    return { source: 'gone' }
  }
})

/**
 * One changed file's diff, from the same source its list was read from: a session's (in one of its
 * commits, when the call names one), or the project folder's uncommitted change. `whole` asks for
 * every line of the file, not three around each change. The status comes from the same git read
 * the list does, never from the caller: a page that thinks a file is untracked cannot make the
 * read treat it as one.
 */
export const diff = read(async (host: RpcHost, input: { path: string; agentId?: string; repo?: string; commit?: string; whole?: boolean }): Promise<FileDiff | null> => {
  const path = text(input.path)
  if (path === undefined) return null
  const context = input.whole === true ? WHOLE_FILE : CONTEXT_LINES
  const agentId = text(input.agentId)
  if (agentId !== undefined) {
    const at = await workOf(host, agentId, input.repo)
    const sha = text(input.commit)
    return (sha !== undefined ? readAgentCommitFileDiff(host.root, at, sha, path, context) : readAgentFileDiff(host.root, at, path, context)).catch(() => null)
  }
  const status: FileGitStatus | undefined = (await readFileStatuses(host.root))[path]
  return status ? readFileDiff(host.root, path, status, { context }).catch(() => null) : null
})

/**
 * What a working session has changed so far: every changed file in its own checkout, with line counts.
 * `[]` for a session with no checkout: its changes are then its branch's, which the handoff shows, and
 * the project folder's own changes are never passed off as the session's.
 */
export const counts = read(async (host: RpcHost, input: { agentId: string }): Promise<FileChange[]> => {
  const agentId = text(input.agentId)
  const checkout = agentId !== undefined ? (await projectSessions(host).sessions({ ids: [agentId] }).catch(() => []))[0]?.checkout : undefined
  if (!checkout) return []
  return readFileChanges(checkout, await readFileStatuses(checkout)).catch(() => [])
})

/** The commits of a session's work, newest first; none for a call naming no session. */
export const commits = read(async (host: RpcHost, input: { agentId: string; repo?: string }): Promise<AgentCommit[]> => {
  const agentId = text(input.agentId)
  if (agentId === undefined) return []
  return readAgentCommits(host.root, await workOf(host, agentId, input.repo)).catch(() => [])
})

/** What one commit of a session's work changed; null when the call names no session, or a commit that is not the session's. */
export const commit = read(async (host: RpcHost, input: { agentId: string; repo?: string; commit: string }): Promise<Record<string, FileMark> | null> => {
  const agentId = text(input.agentId)
  const sha = text(input.commit)
  if (agentId === undefined || sha === undefined) return null
  return readAgentCommitChanges(host.root, await workOf(host, agentId, input.repo), sha).catch(() => null)
})

/** The session's copies of other repositories, by their names in the session's folder: the pane's repo menu lists them after the project. */
export const repos = read(async (_host: RpcHost, input: { agentId: string }): Promise<string[]> => {
  const agentId = text(input.agentId)
  return agentId !== undefined && /^[\w.-]+$/.test(agentId) ? sessionCopies(agentId).catch(() => []) : []
})
