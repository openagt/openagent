import { gitAccounts, type GitAccounts } from './git-accounts.js'

/** OpenAgent with no GitHub account, and no repository on GitHub. */
const NONE: GitAccounts = {
  git: async () => undefined,
  logins: async () => [],
  mergeCommit: async () => ({ pending: false }),
  runAs: async () => undefined,
  people: async () => [],
  push: async () => undefined,
}

/** Put a test's own accounts in place of this computer's, for its process: what `given` leaves out answers as where OpenAgent has no account. The last ones put in place are the ones asked. */
export function standInAccounts(given: Partial<GitAccounts> = {}): void {
  Object.assign(gitAccounts, NONE, given)
}
