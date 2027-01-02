import type { AgentLogins } from '@openagt/agent-driver'

/**
 * An agent provider's accounts for tests (`AgentProvider.accounts`), its list named `list`: installed, its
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
    signOut: () => Promise.resolve(),
    signIn: () => Promise.resolve({ ok: false, error: 'This test signs nobody in.' }),
    isSignInCode: code => /^[\w-]{8,}$/.test(code),
    forget: () => Promise.resolve(),
    usage: () => Promise.resolve(undefined),
    ...more,
  }
}
