import { callerFromEnv, ownedFor, whoseIs } from '@openagt/team'
import { addAccount, nameRefused, OWN_NAME, readAccounts, removeAccount, replaceLogin } from './accounts.js'
import type { LoginWiring } from './wiring.js'
import type { AgentAccount, AgentLogins, LoginWho, SignInSaid } from '@openagt/agent-driver'

// Adding an account and taking one off: a name first, then the person signs in to the account being
// added. How is the agent's own (`RunAgent.accounts`): Claude Code makes a login that lasts a year;
// Codex keeps the account's login in a folder of its own, where it renews it.

/**
 * Log the person's own login out, with the agent's own logout: their terminal is logged out with it.
 * Why not, when it did not go through.
 */
export async function logOut(logins: AgentLogins, wiring: LoginWiring): Promise<string | undefined> {
  const given = logins.envLogins.find(name => wiring.env[name])
  if (given !== undefined) return `This login comes from ${given} in the environment: take it out of there to log out.`
  try {
    await logins.logOut(wiring.env)
  } catch (err) {
    return `The logout did not go through: ${err instanceof Error ? err.message : String(err)}`
  }
  return undefined
}

/** An added account whose login is gone from this computer, by its name: signing in under that name signs in to it again. */
export function signedOutAdded(logins: AgentLogins, name: string, wiring: LoginWiring): AgentAccount | undefined {
  const account = readAccounts(wiring.path(logins.list)).find(a => a.login !== undefined && a.name.toLowerCase() === name.trim().toLowerCase())
  return account && logins.addedLoginThere?.(account, wiring.env) === false ? account : undefined
}

/** The name refused before the browser opens: empty, or one an account has, the person's own by the name it shows; one signed out is signed in to again. */
export async function nameTaken(logins: AgentLogins, name: string, wiring: LoginWiring): Promise<string | undefined> {
  if (signedOutAdded(logins, name, wiring)) return undefined
  const accounts = readAccounts(wiring.path(logins.list))
  const own = accounts.find(a => a.login === undefined)
  const who = own && own.name === OWN_NAME ? await logins.whoIs(own, wiring.env) : undefined
  const shown = who?.name ?? who?.email
  return nameRefused(name, shown !== undefined ? [...accounts, { name: shown }] : accounts)
}

/**
 * Why a sign-in was not kept: the person signed in to `listed`, an account the list has. Says which
 * one, as the browser may have been signed in to it unseen, and `again`, the account signed in to
 * again, may be that very account under another name (#3445).
 */
async function listedAlready(logins: AgentLogins, listed: AgentAccount, again: AgentAccount | undefined, wiring: LoginWiring): Promise<string> {
  const who = await logins.whoIs(listed, wiring.env).catch((): LoginWho => ({}))
  const signedInTo = `The ${logins.service} account you signed in to${who.email !== undefined ? ` (${who.email})` : ''} is already`
  // A teammate's that is not shared: the person's list does not show it.
  const caller = callerFromEnv(wiring.env)
  if (caller && !ownedFor(caller, listed)) return `${signedInTo} on this computer, among ${whoseIs(caller, listed)} accounts.`
  const own = listed.name !== OWN_NAME ? listed.name : who.name
  const on = `${signedInTo} on the list, as ${listed.login !== undefined ? listed.name : `this computer's own login${own !== undefined ? `, ${own}` : ''}`}.`
  if (again) return `${on} If ${again.name} is another account, start again, open the page in a private window, and sign in to ${again.name} there. If it is the same account, remove ${again.name}: you need it only once.`
  if (listed.login !== undefined && logins.addedLoginThere?.(listed, wiring.env) === false) return `${on} It is signed out: sign in to ${listed.name} again instead of adding it.`
  return `${on} To add another account, start again, open the page in a private window, and sign in to that account there.`
}

/** Sign the account in, and keep it under `name`. Why not, when it did not go through. */
export async function signIn(logins: AgentLogins, name: string, wiring: LoginWiring, said: SignInSaid = {}): Promise<string | undefined> {
  const path = wiring.path(logins.list)
  // An added account signed out keeps its place and its name: the sign-in is its again, and what it kept of the old login goes.
  const again = signedOutAdded(logins, name, wiring)
  const signed = await logins.signIn(readAccounts(path).filter(a => a !== again && a.name !== again?.name), said, wiring.env)
  if (!signed.ok) return 'listed' in signed ? listedAlready(logins, signed.listed, again, wiring) : signed.error
  if (again) {
    replaceLogin(again.name, signed.login, path)
    await logins.forget(again, wiring.env)
    return undefined
  }
  try {
    addAccount(name, signed.login, path, new Date(wiring.now()), undefined, callerFromEnv(wiring.env)?.login)
  } catch (err) {
    // Not on the list, so nothing of it is kept beside it either.
    await logins.forget({ name, login: signed.login }, wiring.env)
    throw err
  }
  return undefined
}

/**
 * Take an added account off the list, and say which it was: none when no added account has the
 * name. What the agent keeps of it beside the list goes with it ({@link AgentLogins.forget}).
 */
export async function removeAdded(logins: AgentLogins, name: string, wiring: LoginWiring): Promise<AgentAccount | undefined> {
  const path = wiring.path(logins.list)
  const gone = readAccounts(path).find(a => a.name === name && a.login !== undefined)
  removeAccount(name, path)
  if (gone) await logins.forget(gone, wiring.env)
  return gone
}
