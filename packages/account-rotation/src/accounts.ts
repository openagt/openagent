import type { AgentAccount } from '@openagt/agent-driver'
import { changeAccounts, isLimited, nameRefused } from '@openagt/sessions'
import { inTurnFor, ownsIt, type TeamCaller } from '@openagt/team'

// The accounts a person adds beside each coding agent's own login, kept in the list sessions reads (its store,
// `@openagt/sessions`): adding, renaming, sharing and removing them, and which of them a session may take, in the order it
// tries them. Sessions takes them from this plugin (`SessionAccounts`, #2930); without it, each agent's own login alone.

/** An added account, last in the order, with who it is when that is known, and whose (`owner`, on a machine shared by a team). Refused when the name is taken or empty. */
export function addAccount(name: string, login: string, path: string, now: Date = new Date(), accountId?: string, owner?: string): AgentAccount[] {
  return changeAccounts(accounts => {
    const refused = nameRefused(name, accounts)
    if (refused) throw new Error(refused)
    return [...accounts, { name: name.trim(), login: login.trim(), ...(accountId !== undefined ? { accountId } : {}), added: now.toISOString(), ...(owner !== undefined ? { owner } : {}) }]
  }, path)
}


/** The added account named `name` with a new login: signed in to again, it keeps its place and its name. */
export function replaceLogin(name: string, login: string, path: string): AgentAccount[] {
  return changeAccounts(
    accounts =>
      accounts.map(a =>
        a.name === name && a.login !== undefined
          ? { name: a.name, login: login.trim(), ...(a.added !== undefined ? { added: a.added } : {}), ...(a.owner !== undefined ? { owner: a.owner } : {}), ...(a.shared ? { shared: a.shared } : {}) }
          : a,
      ),
    path,
  )
}


/** The accounts without the added one named `name`. The person's own cannot be removed: the agent has it. */
export function removeAccount(name: string, path: string): AgentAccount[] {
  return changeAccounts(accounts => accounts.filter(a => a.name !== name || a.login === undefined), path)
}


/**
 * The account named `name` under the name `to` (#2529): an added one, or the person's own, which
 * goes by who the agent knows them as until they give it one. Refused when `to` is empty or another
 * account has it.
 */
export function renameAccount(name: string, to: string, path: string): AgentAccount[] {
  const said = to.trim()
  return changeAccounts(accounts => {
    if (!accounts.some(a => a.name === name)) throw new Error(`There is no account named ${name}.`)
    const refused = nameRefused(said, accounts.filter(a => a.name !== name))
    if (refused) throw new Error(refused)
    return accounts.map(a => (a.name === name ? { ...a, name: said } : a))
  }, path)
}


/**
 * The accounts that have a login: the person's own is on the list whether or not the agent has one,
 * and an added one whose login is gone (`addedThere`) too, and a run on one it does not have dies
 * at once, while the next account is free. With no account that has one the list stays: the run
 * says what is wrong.
 */
export function withLogin(accounts: AgentAccount[], ownThere: boolean, addedThere: (account: AgentAccount) => boolean = () => true): AgentAccount[] {
  const there = accounts.filter(a => (a.login === undefined ? ownThere : addedThere(a)))
  return there.length > 0 ? there : accounts
}


/** The accounts a project's runs may use, by name, in the file's order; all of them when it names none, or none that is still there. */
export function usableAccounts(accounts: AgentAccount[], only: readonly string[] | undefined): AgentAccount[] {
  if (only === undefined) return accounts
  const kept = accounts.filter(a => only.includes(a.name))
  return kept.length > 0 ? kept : accounts
}


/** The account a run uses: `prefer` when it is free, else the first free one in the order. None when every one is at a limit. */
export function pickAccount(accounts: AgentAccount[], now: number, prefer?: string): AgentAccount | undefined {
  const preferred = prefer !== undefined ? accounts.find(a => a.name === prefer && !isLimited(a, now)) : undefined
  return preferred ?? accounts.find(a => !isLimited(a, now))
}


/** The account named `name` shared with the team, or not. Only its owner shares it. */
export function shareAccount(name: string, shared: boolean, caller: TeamCaller, path: string): AgentAccount[] {
  return changeAccounts(accounts => {
    const account = accounts.find(a => a.name === name)
    if (!account || !ownsIt(caller, account)) throw new Error(`There is no account of yours named ${name}.`)
    return accounts.map(a => {
      if (a !== account) return a
      const { shared: _was, ...rest } = a
      return shared ? { ...rest, shared: true as const } : rest
    })
  }, path)
}


/**
 * The accounts a run started for `caller` may use, in the order it tries them: theirs, then the
 * ones teammates share ({@link inTurnFor}). A teammate's account is taken only when all of
 * the caller's own are at a limit (or past their line, for unattended work). All of them in the
 * file's order, with no caller.
 */
export function accountsFor(accounts: AgentAccount[], caller: TeamCaller | undefined): AgentAccount[] {
  return inTurnFor(caller, accounts, account => account)
}
