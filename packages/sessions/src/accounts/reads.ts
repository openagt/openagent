import { hostname } from 'node:os'
import { callerFromEnv } from '@openagt/team'
import type { AgentLogins, LoginWho } from '@openagt/agent-driver'
import { loginsThere, OWN_NAME, preferredFirst, readAccounts, shownAccounts, takenAccounts, type ShownAccount } from './accounts.js'
import { addingNow, type AddingNow } from './adding.js'
import type { LoginWiring } from './wiring.js'

// What the command's reads answer (`list`, `adding`), for the command and for the server part the
// card reads through alike.

/** An agent's account as `list` says it. */
export type ListedAccount = ShownAccount & { who?: string; signedOut?: true; computer?: string; signedInAs?: LoginWho }

/**
 * A list's accounts as `list` says them. The person's own says the computer it is a login on, who
 * it is while it goes by no name they gave it, as `who`, and `signedOut` when the agent has no login
 * of theirs: runs skip it then. Each one signed in says who it is at the agent's service, as
 * `signedInAs`, where the agent keeps that. Commands still take its `name`. `first` is the account
 * the person's sessions start on, so the first of the list, where they picked one. With several
 * accounts per agent switched off, the agent's one account alone.
 */
export async function listed(logins: AgentLogins, wiring: LoginWiring, first?: string): Promise<ListedAccount[]> {
  const path = wiring.path(logins.list)
  const caller = callerFromEnv(wiring.env)
  const added = readAccounts(path)
  const accounts = preferredFirst(shownAccounts(takenAccounts(added, await wiring.several(), caller, loginsThere(logins, wiring.env)), caller), first)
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

/** What `list` answers: each list's accounts by its name, in the order runs try them, and the lists whose agent's program this computer does not have. */
export interface Listing {
  [list: string]: ListedAccount[] | string[]
  notInstalled: string[]
}

/** `first`: the account the person's sessions start on, by the list it is on. */
export async function listing(wiring: LoginWiring, first: Readonly<Record<string, string>> = {}): Promise<Listing> {
  const all = await wiring.logins()
  const [lists, installed] = await Promise.all([Promise.all(all.map(logins => listed(logins, wiring, first[logins.list]))), Promise.all(all.map(logins => logins.installed()))])
  return { ...Object.fromEntries(all.map((logins, at) => [logins.list, lists[at]!])), notInstalled: all.filter((_, at) => !installed[at]).map(logins => logins.list) }
}

/** What `adding` answers: how adding stands for each list. */
export async function addingAll(wiring: LoginWiring): Promise<Record<string, AddingNow>> {
  return Object.fromEntries((await wiring.logins()).map(logins => [logins.list, addingNow(logins.list, wiring)]))
}
