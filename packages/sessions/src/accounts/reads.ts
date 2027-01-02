import { hostname } from 'node:os'
import { callerFromEnv } from '@openagt/team'
import type { AgentLogins, LoginWho } from '@openagt/agent-driver'
import { OWN_NAME, readAccounts, shownAccounts, type ShownAccount } from './accounts.js'
import { addingNow, type AddingNow } from './adding.js'
import type { LoginWiring } from './wiring.js'

// What the command's reads answer (`list`, `adding`), for the command and for the server part the
// card reads through alike.

/** An agent's account as `list` says it. `picked`: the person's Default profile starts sessions on it, before the others. */
export type ListedAccount = ShownAccount & { who?: string; signedOut?: true; computer?: string; signedInAs?: LoginWho; picked?: true }

/**
 * A list's accounts as `list` says them. The person's own says the computer it is a login on, who
 * it is while it goes by no name they gave it, as `who`, and `signedOut` when the agent has no login
 * of theirs: sessions skip it then. Each one signed in says who it is at the agent's service, as
 * `signedInAs`, where the agent keeps that. Commands still take its `name`. `picked` is the account
 * the person's Default profile starts on, where they picked one: said, not moved, as a session can
 * be started on none picked.
 */
export async function listed(logins: AgentLogins, wiring: LoginWiring, picked?: string): Promise<ListedAccount[]> {
  const path = wiring.path(logins.list)
  const caller = callerFromEnv(wiring.env)
  const added = readAccounts(path)
  const accounts = shownAccounts(added, caller, wiring.now()).map((a): ShownAccount & { picked?: true } => (a.name === picked ? { ...a, picked: true } : a))
  const there = logins.ownLoginThere(wiring.env)
  const unnamed = (a: ShownAccount): boolean => a.name === OWN_NAME
  const computer = hostname().replace(/\.local$/i, '')
  // An added one whose login is gone from this computer is signed out too: signed in to again under its name.
  const outOfAdded = (a: ShownAccount): boolean => {
    const account = added.find(one => one.name === a.name && one.login !== undefined)
    return account !== undefined && logins.addedLoginThere?.(account, wiring.env) === false
  }
  return Promise.all(
    accounts.map(async (a): Promise<ListedAccount> => {
      const login = added.find(one => one.name === a.name)
      const out = a.own ? !there : outOfAdded(a)
      const who = login && !out ? await logins.whoIs(login, wiring.env).catch((): LoginWho => ({})) : {}
      const signedInAs = Object.keys(who).length > 0 ? { signedInAs: who } : {}
      const shown = who.name ?? who.email
      if (a.own) return { ...a, computer, ...(unnamed(a) && shown !== undefined ? { who: shown } : {}), ...(out ? { signedOut: true as const } : {}), ...signedInAs }
      return { ...a, ...(out ? { signedOut: true as const } : {}), ...signedInAs }
    }),
  )
}

/** What `list` answers: each list's accounts by its name, in the order sessions try them, and the lists whose agent's program this computer does not have. */
export interface Listing {
  [list: string]: ListedAccount[] | string[]
  notInstalled: string[]
  /** The lists whose account holds a login at each of several providers. */
  ofProviders: string[]
}

/** `picked`: the account the person's Default profile starts on, by the list it is on. */
export async function listing(wiring: LoginWiring, picked: Readonly<Record<string, string>> = {}): Promise<Listing> {
  const all = await wiring.logins()
  const [lists, installed] = await Promise.all([Promise.all(all.map(logins => listed(logins, wiring, picked[logins.list]))), Promise.all(all.map(logins => logins.installed()))])
  return { ...Object.fromEntries(all.map((logins, at) => [logins.list, lists[at]!])), notInstalled: all.filter((_, at) => !installed[at]).map(logins => logins.list), ofProviders: all.filter(logins => logins.providers).map(logins => logins.list) }
}

/** What `adding` answers: how adding stands for each list. */
export async function addingAll(wiring: LoginWiring): Promise<Record<string, AddingNow>> {
  return Object.fromEntries((await wiring.logins()).map(logins => [logins.list, addingNow(logins.list, wiring)]))
}
