import type { AgentLogins } from '@openagt/agent-driver'
import { fakePlugins } from '@openagt/plugins/testing'
import { loginWiring, type LoginWiring } from './wiring.js'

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

/** The logins of the user `env` is, with several accounts per agent switched on: what a list of two accounts or more is read with. */
export function severalWiring(env: NodeJS.ProcessEnv): LoginWiring {
  return { ...loginWiring(fakePlugins(), env), several: () => Promise.resolve(true) }
}
