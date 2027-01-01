import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { AgentAccount } from '@openagt/agent-driver'

// The Claude accounts sessions may use (`@openagt/agent-driver` keeps the list): the person's own
// login, which Claude Code keeps (the Mac's Keychain, else its own login file), and the ones added
// beside it, each a whole login of Claude Code's own in a folder of OpenAgent's
// (`CLAUDE_CONFIG_DIR`), signed in with `claude auth login` (his pick, 2026-11-25: such a login
// says how full it is, `/usage`, as a login made for a computer nobody sits at does not). A turn on
// an added account runs with that folder for Claude Code's own, linked to the person's
// conversations and setup, so a conversation one account started the next goes on with: the
// person's terminal never changes account.

/** The name Claude Code reads a login under that was made for a computer nobody sits at. */
export const CLAUDE_TOKEN_ENV = 'CLAUDE_CODE_OAUTH_TOKEN'

/** The logins Claude Code takes from its environment before its own. */
export const CLAUDE_ENV_LOGINS = [CLAUDE_TOKEN_ENV, 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] as const

/** The folder added accounts are kept in, one folder each: `$XDG_STATE_HOME/agent-driver/claude-accounts`, or under `~/.local/state`. */
export function claudeAccountsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env['XDG_STATE_HOME'] || join(env['HOME'] || homedir(), '.local', 'state'), 'agent-driver', 'claude-accounts')
}

/** What names an added account's folder: what this package made it with, never a login of another kind. */
const FOLDER_LOGIN = /^acct-[0-9a-f]{16}$/

/** Whether `account` is one added here with a folder of its own (an account added before, as a login for a computer nobody sits at, is not). */
export function isFolderAccount(account: AgentAccount): boolean {
  return account.login !== undefined && FOLDER_LOGIN.test(account.login)
}

/** An added account's folder, where Claude Code keeps its login: the list names it by {@link AgentAccount.login}. */
export function accountFolder(account: AgentAccount, env: NodeJS.ProcessEnv = process.env): string {
  if (!isFolderAccount(account)) throw new Error(`${account.name} has no Claude login on this computer: sign in to it again`)
  return join(claudeAccountsDir(env), account.login!)
}

/**
 * The person's own Claude folder, as a turn on an added account hands it on: there,
 * `CLAUDE_CONFIG_DIR` is the account's folder, and so it is for every command its agent runs.
 */
export const PERSONAL_CLAUDE_DIR_ENV = 'OPENAGENT_PERSONAL_CLAUDE_DIR'

/**
 * The folder Claude Code keeps the person's own setup and conversations in: the one a turn on an
 * added account hands on ({@link PERSONAL_CLAUDE_DIR_ENV}), else `CLAUDE_CONFIG_DIR`, else
 * `~/.claude`. Never an added account's folder: OpenAgent's code run by an agent on one (a script
 * of its own, the dashboard it tries out) would link that folder's conversations to themselves, a
 * loop Claude Code can write no conversation through, and every one on the account would lose
 * what it said meanwhile.
 */
export function personalClaudeDir(env: NodeJS.ProcessEnv): string {
  const said = [env[PERSONAL_CLAUDE_DIR_ENV], env['CLAUDE_CONFIG_DIR']].find(dir => dir !== undefined && dir !== '' && !isAccountsPath(dir, env))
  return said ?? join(env['HOME'] || homedir(), '.claude')
}

/** `env` as the person's own login runs with: on an added account's turn, their own Claude folder back in its place. */
export function ownEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const personal = personalClaudeDir(env)
  if (!env['CLAUDE_CONFIG_DIR'] || env['CLAUDE_CONFIG_DIR'] === personal) return env
  const { CLAUDE_CONFIG_DIR: _account, ...rest } = env
  // Unsaid when it is Claude Code's own default: said, it would look for the login in it, not beside it.
  return personal === join(env['HOME'] || homedir(), '.claude') ? rest : { ...rest, CLAUDE_CONFIG_DIR: personal }
}

/** Whether `dir` is in the folder added accounts are kept in. */
function isAccountsPath(dir: string, env: NodeJS.ProcessEnv): boolean {
  const path = relative(claudeAccountsDir(env), resolve(dir))
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

/** What an added account's folder shares with the person's: their conversations, always; their setup, which the session's switches load or leave as for any account. */
const SHARED = ['projects', 'settings.json', 'CLAUDE.md', 'rules', 'agents', 'commands', 'skills', 'plugins', 'output-styles', 'hooks']

/**
 * Link what `folder` shares with the person's own Claude folder ({@link SHARED}), where they have
 * it: a conversation goes on whichever account takes the turn, and the person's setup is theirs on
 * every account. Never their `.claude.json`, which holds who their login is.
 */
export function linkShared(folder: string, personal: string): void {
  // A folder is never linked to itself: each link would point at its own place.
  if (resolve(folder) === resolve(personal)) return
  // Made when missing, as Claude Code makes it on a first run, so every account's conversations end up in one place.
  mkdirSync(join(personal, 'projects'), { recursive: true })
  for (const name of SHARED) {
    const target = join(personal, name)
    if (!existsSync(target)) continue
    const link = join(folder, name)
    let found: ReturnType<typeof lstatSync> | undefined
    try {
      found = lstatSync(link)
    } catch {
      found = undefined
    }
    if (found?.isSymbolicLink() && readlinkSync(link) === target) continue
    // Something of Claude Code's own in its place is never thrown away.
    if (found && !found.isSymbolicLink()) continue
    if (found) rmSync(link, { force: true })
    try {
      symlinkSync(target, link)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
}

/**
 * `env` with `folder` for Claude Code's own: the login it keeps there, and none of a login handed
 * in beside it. The person's own folder goes with it ({@link PERSONAL_CLAUDE_DIR_ENV}), for what
 * runs under it to tell the two apart.
 */
export function folderEnv(folder: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const rest = Object.fromEntries(Object.entries(env).filter(([name]) => !(CLAUDE_ENV_LOGINS as readonly string[]).includes(name)))
  return { ...rest, CLAUDE_CONFIG_DIR: folder, [PERSONAL_CLAUDE_DIR_ENV]: personalClaudeDir(env) }
}

/**
 * Claude Code stops before it goes on with another account's conversation (2.1.341). Whoever added an account wants just
 * that, and has it here; whoever added none is still stopped, as when they sign in as someone else.
 */
const GOES_ON = { CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '1' }

/** Whether an account was added on this computer beside the person's own login. */
function addedOne(env: NodeJS.ProcessEnv): boolean {
  try {
    return readdirSync(claudeAccountsDir(env)).some(name => FOLDER_LOGIN.test(name))
  } catch {
    return false
  }
}

/** The environment a turn on `account` runs with: an added account's folder, linked to the person's own; the person's own login in their own folder ({@link ownEnv}). */
export function accountEnv(account: AgentAccount, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (account.login === undefined) return addedOne(env) ? { ...ownEnv(env), ...GOES_ON } : ownEnv(env)
  const folder = accountFolder(account, env)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  linkShared(folder, personalClaudeDir(env))
  return { ...folderEnv(folder, env), ...GOES_ON }
}

/** The file Claude Code keeps who the person's own login is in, and the MCP servers they set up for themselves. */
const personalFile = (env: NodeJS.ProcessEnv): string => join(ownEnv(env)['CLAUDE_CONFIG_DIR'] ?? env['HOME'] ?? homedir(), '.claude.json')

/**
 * The MCP servers the person set up for themselves, for a turn that runs with an added account's folder: an account has a
 * `.claude.json` of its own, with none in it. Nothing for their own login, which has them.
 */
export function personalServers(env: NodeJS.ProcessEnv): Record<string, unknown> {
  if (!env['CLAUDE_CONFIG_DIR'] || !isAccountsPath(env['CLAUDE_CONFIG_DIR'], env)) return {}
  try {
    return { ...(JSON.parse(readFileSync(personalFile(env), 'utf8')) as { mcpServers?: Record<string, unknown> }).mcpServers }
  } catch {
    return {}
  }
}

/** Who the login kept in a Claude folder is, as Claude Code keeps it after a sign-in; none when it keeps none. */
export function folderAccountId(folder: string): string | undefined {
  try {
    const id = (JSON.parse(readFileSync(join(folder, '.claude.json'), 'utf8')) as { oauthAccount?: { accountUuid?: unknown } }).oauthAccount?.accountUuid
    return typeof id === 'string' && id.trim() !== '' ? id.trim() : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether the login Claude Code keeps in `dir` has ended: it reached its time limit, and Claude Code
 * emptied it and wrote why (`loginEnded`). Who it was stays in `.claude.json`, so that file alone
 * says a login is there that no turn can run on (#3179). Where Claude Code keeps its logins
 * elsewhere (the Mac's Keychain) nothing says so, and a turn on it does.
 */
export function loginEnded(dir: string): boolean {
  try {
    const ended = (JSON.parse(readFileSync(join(dir, '.credentials.json'), 'utf8')) as { claudeAiOauth?: { loginEnded?: unknown } }).claudeAiOauth?.loginEnded
    return typeof ended === 'string' && ended !== ''
  } catch {
    return false
  }
}

/**
 * Who the person's own Claude login on this computer is, as Claude Code keeps it after a browser
 * login: what a login this computer makes for another goes with. Nothing when it is signed in to
 * no account, or keeps no id.
 */
export function claudeAccountHere(env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    const kept = JSON.parse(readFileSync(personalFile(env), 'utf8')) as { oauthAccount?: { accountUuid?: unknown } }
    const id = kept.oauthAccount?.accountUuid
    return typeof id === 'string' && id.trim() !== '' ? id.trim() : undefined
  } catch {
    return undefined
  }
}
