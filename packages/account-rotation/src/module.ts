import type { SessionPlugin } from '@openagt/sessions/plugin'
import { defineModule } from '@openagt/plugins'
import { rotatingAccounts } from './given.js'

/**
 * account-rotation, a plugin kept per computer (#2930): the accounts a person adds beside each coding agent's own
 * login, and the next free one taking over at a usage limit, the same conversation going on. Sessions takes its
 * accounts from it (`SessionAccounts`); off, every session is on its coding agent's own login. Its UI part
 * (`../dashboard/`) adds, renames, shares and removes them on the coding agent accounts card.
 */
export default defineModule<SessionPlugin>({
  name: 'account-rotation',
  plugin: { scope: 'computer', label: 'Account rotation', about: 'Several accounts for each coding agent: when one reaches its usage limit, the session goes on with the next one.' },
  sessions: { accounts: rotatingAccounts },
})
