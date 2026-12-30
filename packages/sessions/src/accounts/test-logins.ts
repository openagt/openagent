import type { AgentAccount, AgentLogins } from '@openagt/agent-driver'
import { accountsPath, changeAccounts, readAccounts } from './accounts.js'
import type { SessionAccounts } from '../plugin.js'

/**
 * A coding agent's accounts for tests (`RunAgent.accounts`), its list named `list`: installed, its
 * own login there, every part swappable. A sign-in nothing swapped refuses.
 */
export function testLogins(list: string, more: Partial<AgentLogins> = {}): AgentLogins {
  return {
    list,
    service: list.charAt(0).toUpperCase() + list.slice(1),
    envLogins: [],
    installed: () => Promise.resolve(true),
    ownLoginThere: () => true,
    whoIs: () => Promise.resolve({}),
    logOut: () => Promise.resolve(),
    signIn: () => Promise.resolve({ ok: false, error: 'This test signs nobody in.' }),
    isSignInCode: code => /^[\w-]{8,}$/.test(code),
    forget: () => Promise.resolve(),
    usage: () => Promise.resolve(undefined),
    ...more,
  }
}

/** An account added beside the own login, written as the plugin that adds them (account-rotation) writes it: last. */
export function addTestAccount(name: string, login: string, path: string, more: Partial<AgentAccount> = {}): AgentAccount[] {
  return changeAccounts(accounts => [...accounts, { name, login, ...more }], path)
}

/** The account named `name` under the name `to`, as that plugin renames it. */
export function renameTestAccount(name: string, to: string, path: string): AgentAccount[] {
  return changeAccounts(accounts => accounts.map(account => (account.name === name ? { ...account, name: to } : account)), path)
}

/** Every account of a list's file, in its order, as that plugin gives sessions them with no team: what a test with several reads them with (`LoginWiring.accounts`). */
export function allAccounts(env: NodeJS.ProcessEnv): (list: string) => Promise<AgentAccount[]> {
  return list => Promise.resolve(readAccounts(accountsPath(list, env)))
}

/**
 * What gives sessions their accounts beside the own login in a test: every account of a list's file, in its order. Its
 * rotation starts on the one picked, else the file's first, and takes no turns (the plugin's own tests run them).
 */
export const testAccounts: SessionAccounts = {
  of: (list, _caller, env) => readAccounts(accountsPath(list, env)),
  rotation: (logins, { prefer }) => ({
    first: env => {
      const accounts = readAccounts(accountsPath(logins.list, env))
      return accounts.find(account => account.name === prefer) ?? accounts[0]
    },
    turn: () => Promise.reject(new Error('This test takes no turns.')),
  }),
}
