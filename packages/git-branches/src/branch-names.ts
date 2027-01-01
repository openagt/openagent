import { AGENT_BRANCH_PREFIX, agentBranchName, isAgentBranch } from '@openagt/sessions/folder'

/**
 * The session name a checkout's branch carries: `agent-<session name>` minus the prefix. The name
 * is read off the branch and never recorded beside it — a checkout has one branch, and that
 * branch is the name. Undefined for a branch the package did not mint, and while the agent has
 * not named its session: the branch is still the one the checkout was created on, which the
 * session id names — a caller without an id has no such branch to rule out.
 */
export function sessionNameOf(branch: string | undefined, sessionId: string | undefined): string | undefined {
  if (!branch || !isAgentBranch(branch) || (sessionId !== undefined && branch === agentBranchName(sessionId))) return undefined
  return branch.slice(AGENT_BRANCH_PREFIX.length)
}
