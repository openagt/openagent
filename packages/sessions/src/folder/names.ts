/**
 * The naming rules for everything the package mints in git, and the layout they imply under
 * `.branches/`. Pure: no imports at all, so browser-safe code can name branches too.
 */

/**
 * Where a project's checkouts live: `<repo>/.branches/`, one directory per checkout, each named
 * as the branch it is on. Dotted on purpose: a `*` glob does not match a leading dot, so type-checkers, test runners and
 * formatters run in the project never descend into N copies of the repository.
 */
export const BRANCHES_DIR = '.branches'

/** A session id is path-safe: no separators or traversal, only our own charset. */
export function isSafeSessionId(id: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(id)
}

/**
 * What every branch the package mints is named under. Slash-free on purpose: a `/` in a ref name
 * never resolves as a cloud session's revision (anthropics/claude-code#87235), and it is what
 * lets a checkout directory be named exactly as its branch.
 */
export const AGENT_BRANCH_PREFIX = 'agent-'

/**
 * The branch a checkout is created on: `agent-<session id>`. The session id exists before the session
 * name does, so the branch is created from the id and renamed once the agent picks a name. It is
 * also the checkout directory's name under `.branches/`, so the listing reads as branch names.
 */
export function agentBranchName(sessionId: string): string {
  return `${AGENT_BRANCH_PREFIX}${sessionId}`
}

/** The inverse of {@link agentBranchName}: the session id a checkout directory's name carries. */
export function sessionIdFromFolder(name: string): string {
  return name.slice(AGENT_BRANCH_PREFIX.length)
}

/**
 * Whether a branch is one the package minted for an agent: the branch a checkout was created on,
 * or the session-named `agent-<name>` it was renamed to. The only branches the package ever
 * renames or deletes; a branch of the user's own is out of reach by name alone.
 */
export function isAgentBranch(name: string): boolean {
  return name.startsWith(AGENT_BRANCH_PREFIX)
}

/**
 * The folder in a session's folder its commands keep their scratch files in (their `TMPDIR`,
 * `scratch.ts`): no copy of a repo takes its name.
 */
export const SCRATCH_DIR = 'tmp'
