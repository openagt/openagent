import { mkdtempSync, rmSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Refused } from '@openagt/command'
import { errorMessage } from '@openagt/git'
import type { GhRunner } from './gh.js'
import { HOST, accountDir, accountsRoot, asAccount, isAccountDir, keepVerified, listedAccounts, picksPath, readFacts, sessionEnv, sessionsAccount, verifiedToken, whoAmI, type AccountFacts } from './accounts.js'

/**
 * The account a command works as: one of OpenAgent's own, never the person's `gh`. Inside a session,
 * the account the session was given; elsewhere, the account sessions use. With none, the command is
 * refused and says where one is added. A token kept under an account's name goes out only once
 * GitHub said it is that account's. The refusals are the command line's: only it asks.
 */

/**
 * `gh` working as one of OpenAgent's accounts: the one a session was given, when this runs inside
 * one; else the account sessions use, with its token for git too, so a push `gh` makes goes as it.
 */
export async function workingGh({ gh, cwd, env }: { gh: GhRunner; cwd: string; env: NodeJS.ProcessEnv }): Promise<GhRunner> {
  const root = accountsRoot(env)
  const given = env['GH_CONFIG_DIR']
  if (given !== undefined && isAccountDir(root, given)) return asAccount(gh, given)
  const login = sessionsAccount(await listedAccounts(root, cwd, gh), picksPath(env))
  if (login === undefined) throw noAccount()
  return ghOf(login, { gh, cwd, env })
}

/**
 * `gh` working as OpenAgent's account `login` and no other, with its token for git too: what acts
 * on GitHub where whose account it is matters, such as a 👀 that says which agent saw a comment.
 * Refused when OpenAgent has no such account, or no token GitHub says is its own.
 */
export async function ghAs(login: string, { gh, cwd, env }: { gh: GhRunner; cwd: string; env: NodeJS.ProcessEnv }): Promise<GhRunner> {
  return ghOf((await accountNamed(login, cwd, gh, env)).login, { gh, cwd, env })
}

async function ghOf(login: string, { gh, cwd, env }: { gh: GhRunner; cwd: string; env: NodeJS.ProcessEnv }): Promise<GhRunner> {
  const dir = accountDir(accountsRoot(env), login)
  const working = sessionEnv(await tokenOf(login, dir, cwd, gh), dir, readFacts(dir), env)
  return (args, at, more, input) => gh(args, at, { ...working, ...more }, input)
}

/** One of OpenAgent's accounts: `user`, when named, else the one sessions use; refused when OpenAgent has no such account. */
export async function accountNamed(user: string | undefined, cwd: string, gh: GhRunner, env: NodeJS.ProcessEnv): Promise<{ login: string; dir: string }> {
  const root = accountsRoot(env)
  const accounts = await listedAccounts(root, cwd, gh)
  if (user !== undefined && !accounts.some(a => a.login === user)) {
    throw new Refused({ ok: false, reason: 'no-account', login: user }, `OpenAgent has no GitHub account ${user} on this computer: add it in OpenAgent's Settings › Accounts`)
  }
  const login = user ?? sessionsAccount(accounts, picksPath(env))
  if (login === undefined) throw noAccount()
  return { login, dir: accountDir(root, login) }
}

/**
 * One of OpenAgent's accounts, `user` when named, else the one sessions use, with its token: how work
 * outside a session reaches GitHub's API as that account. Refused, in words for the person, when OpenAgent has no such
 * account, or no token GitHub says is its own.
 */
export async function accountToken(cwd: string, user: string | undefined, gh: GhRunner, env: NodeJS.ProcessEnv = process.env): Promise<{ login: string; token: string }> {
  const { login, dir } = await accountNamed(user, cwd, gh, env)
  return { login, token: await tokenOf(login, dir, cwd, gh) }
}

/** Why a command finds no account to work as, OpenAgent having none: the line a session's check says (`sessionAccountMissing` says it with its press). */
export const NO_ACCOUNT = "OpenAgent has no GitHub account: add one in OpenAgent's Settings › Accounts"

function noAccount(): Refused {
  return new Refused({ ok: false, reason: 'no-account' }, NO_ACCOUNT)
}

/**
 * `login`'s token as OpenAgent keeps it, once GitHub said it is that account's: a login kept under
 * one name can be another account's, and nothing must go out as someone else than it says. GitHub
 * is asked once a day per token, not once per command: every command asking it was most of the
 * account's hourly calls with one page open.
 */
export async function tokenOf(login: string, dir: string, cwd: string, gh: GhRunner): Promise<string> {
  let token: string
  try {
    token = (await keptToken(dir, cwd, gh)).trim()
  } catch (err) {
    const detail = errorMessage(err)
    throw new Refused({ ok: false, reason: 'no-token', login, detail }, `OpenAgent has no token for ${login}: ${detail}`)
  }
  // GitHub said it is this account's not long ago: the same token is still the same account's.
  if (verifiedToken(dir, token, login)) return token
  const whose = (await factsOfToken(token, cwd, gh, login)).login
  if (whose.toLowerCase() !== login.toLowerCase()) {
    throw new Refused({ ok: false, reason: 'not-that-account', login, whose }, `the login OpenAgent keeps for ${login} is ${whose}'s on GitHub: add ${login} again in OpenAgent's Settings › Accounts`)
  }
  keepVerified(dir, token, login)
  return token
}

/** The tokens `gh` said each account's folder holds, per runner, under the stamp of the file it keeps them in. */
const tokens = new WeakMap<GhRunner, Map<string, { stamp: string; token: Promise<string> }>>()

/**
 * The token `gh` keeps in the account's folder `dir`, asked again only once its `hosts.yml`, where
 * `gh` writes it, changed: every read that reaches GitHub as an account asks for it, a process each
 * time. Asked each time where there is no such file; a failure is not kept.
 */
async function keptToken(dir: string, cwd: string, gh: GhRunner): Promise<string> {
  const ask = () => asAccount(gh, dir)(['auth', 'token', '--hostname', HOST], cwd)
  const written = await stat(join(dir, 'hosts.yml')).catch(() => undefined)
  if (!written) return ask()
  const stamp = `${written.ino} ${written.mtimeMs} ${written.size}`
  let kept = tokens.get(gh)
  if (!kept) tokens.set(gh, (kept = new Map()))
  const known = kept.get(dir)
  if (known?.stamp === stamp) return known.token
  const entry = { stamp, token: ask() }
  kept.set(dir, entry)
  entry.token.catch(() => {
    if (kept.get(dir) === entry) kept.delete(dir)
  })
  return entry.token
}

/** Who GitHub says a token is, asked with that token alone: no account's folder, and not the person's. `login`, when given, names the account it was asked for. */
async function factsOfToken(token: string, cwd: string, gh: GhRunner, login?: string): Promise<AccountFacts> {
  const none = mkdtempSync(join(tmpdir(), 'openagent-gh-'))
  try {
    return await whoAmI((args, at, env, input) => asAccount(gh, none)(args, at, { ...env, GH_TOKEN: token }, input), cwd)
  } catch (err) {
    const detail = errorMessage(err)
    const whose = login !== undefined ? `${login}'s login` : 'the login'
    // Only GitHub's own 401 says the login is over: a GitHub out of reach says nothing of it.
    throw new Refused({ ok: false, reason: 'no-token', ...(login !== undefined ? { login } : {}), detail }, /\bHTTP 401\b/.test(detail) ? `GitHub no longer accepts ${whose}: add ${login ?? 'the account'} again in OpenAgent's Settings › Accounts` : `Could not ask GitHub about ${whose}: ${detail}`)
  } finally {
    rmSync(none, { recursive: true, force: true })
  }
}
