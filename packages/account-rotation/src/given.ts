import { accountsPath, readAccounts } from '@openagt/sessions'
import type { SessionAccounts } from '@openagt/sessions/plugin'
import { accountsFor } from './accounts.js'
import { accountRotation } from './rotation.js'

/** What this plugin gives sessions (`SessionAccounts`): a person's accounts of a list, theirs and the shared ones, and the rotation a session goes on. */
export const rotatingAccounts: SessionAccounts = {
  of: (list, caller, env) => accountsFor(readAccounts(accountsPath(list, env)), caller),
  rotation: (logins, option) => accountRotation(logins, option),
}
