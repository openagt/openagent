import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { probeCli, type AgentAccount, type AgentLogins, type DriverAccountUsage, type LoginWho, type UsageWindow } from '@openagt/agent-driver'
import { accountFolder, CLAUDE_ENV_LOGINS, claudeAccountHere, claudeAccountsDir, folderAccountId, folderEnv, isFolderAccount, linkShared, loginEnded, ownEnv, personalClaudeDir } from './claude-accounts.js'
import { claudeUsagePath, keptClaudeReading, readClaudeUsage } from './claude-code-usage.js'
import { isSignInCode, mintClaude, type Mint } from './claude-login.js'

// Claude Code's accounts (`CodingAgent.accounts`, the list `claude`): the person's own login, which
// Claude Code keeps, and the ones added beside it, each a whole login of Claude Code's own in a
// folder of its own (`claude auth login`, `claude-accounts.ts`), which Claude Code renews as it
// uses it, until the login reaches its time limit. Removing one from the list signs it out there and
// takes its folder away. One whose login is gone or has ended is said signed out: signed in to
// again, it keeps its place on the list.
//
// How full a login is, Claude Code says through `/usage`, and it refuses `/usage` when asked too
// often, for minutes, whoever asks: every tab of a card and OpenAgent's own poller count against
// one login. So the reading kept for everyone on this computer (`readClaudeUsage`) serves the
// cards for longer than OpenAgent's poller waits between its own reads; an added account's is
// kept in its folder. A failed reading serves nobody: it may say more of the process that took it
// (a sandbox with no credentials) than of the login.

/** How long a reading of `/usage` serves everyone on this computer: a little over the five minutes OpenAgent's poller waits. */
export const READING_KEPT_MS = 6 * 60_000

/** How long Claude Code's logout gets: a page's call ends at 30 seconds. */
const SIGN_OUT_MS = 25_000

/** A model's own week by the name a turn gives it: `Current week (Opus)` is `seven_day_opus`, and `Current week (Sonnet only)` `seven_day_sonnet`. */
function modelWeek(label: string): string | undefined {
  const model = /\(([^)]+?)(?: only)?\)/.exec(label)?.[1]?.trim().toLowerCase()
  return model ? `seven_day_${model}` : undefined
}

/** A `/usage` reading in the names a turn's own windows go by; none for one that said nothing. */
function readingWindows(usage: DriverAccountUsage): UsageWindow[] | undefined {
  if (!usage.available) return undefined
  const windows = usage.windows.flatMap((window): UsageWindow[] => {
    const name = window.kind === 'session' ? 'five_hour' : window.kind === 'week' ? 'seven_day' : window.kind === 'week-model' ? modelWeek(window.label) : undefined
    return name ? [{ window: name, percentUsed: window.percentUsed, ...(window.resetsAt !== undefined ? { resetsAt: window.resetsAt } : {}) }] : []
  })
  return windows.length > 0 ? windows : undefined
}

/** Where Claude Code keeps the person's own login: where CLAUDE_CONFIG_DIR says, else the home. */
function ownDir(env: NodeJS.ProcessEnv): string {
  return ownEnv(env)['CLAUDE_CONFIG_DIR'] ?? env['HOME'] ?? homedir()
}

/** Who the login kept in `dir` is, as Claude Code keeps it after a browser login: its account's display name, email and plan. */
function whoIn(dir: string): LoginWho {
  try {
    const account = (JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8')) as { oauthAccount?: Record<string, unknown> }).oauthAccount ?? {}
    const said = (key: string): string | undefined => {
      const value = account[key]
      return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
    }
    const [name, email, plan] = [said('displayName'), said('emailAddress'), said('planDisplayName')]
    return { ...(name !== undefined ? { name } : {}), ...(email !== undefined ? { email } : {}), ...(plan !== undefined ? { plan } : {}) }
  } catch {
    return {}
  }
}

/** What a person is told of a login whose plan ended, and where they renew it. */
export const PLAN_ENDED = 'This Claude account has no paid plan: its plan has ended or a payment is past due. Renew it at https://claude.ai/settings/billing'

/**
 * Whether the login kept in `dir` has no paid plan, as Claude Code keeps it: billed for nothing, and
 * no plan named. A login stays signed in when its plan ends, and `/usage` then names no limit (#3249).
 */
function unpaid(dir: string): boolean {
  try {
    const account = (JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8')) as { oauthAccount?: Record<string, unknown> }).oauthAccount
    return account?.['billingType'] === 'none' && !account['planDisplayName']
  } catch {
    return false
  }
}

/** What Claude Code's accounts reach for, swapped in tests: never the real `claude`, which would log this computer's person out. */
export interface ClaudeLoginsDeps {
  /** How a sign-in is run. Claude Code's own (`claude auth login`, in the account's folder) when unsaid. */
  mint?: Mint
  /** Claude Code's `/usage`, of the person's own login. */
  usage?: () => Promise<DriverAccountUsage>
  /** Claude Code's `/usage` with `env`, its reading kept in `keptIn`: an added account's. */
  usageIn?: (env: NodeJS.ProcessEnv, keptIn: string) => Promise<DriverAccountUsage>
  /** Claude Code's own logout with `env`: an added account's, as it is removed from the list. */
  signOutIn?: (env: NodeJS.ProcessEnv) => Promise<void>
  /** The clock a kept reading is told old by. */
  now?: () => number
}

/** Where an added account's `/usage` reading is kept: in its folder, with its login. */
const USAGE_FILE = 'openagent-usage.json'

/** A folder's names; none when it is not there. */
function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Claude Code's own logout with `env`. */
function signOutOfClaude(env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise<void>((resolve, reject) => execFile('claude', ['auth', 'logout'], { env, timeout: SIGN_OUT_MS }, err => (err ? reject(err) : resolve())))
}

/** Claude Code's accounts on this computer. */
export function claudeLogins(deps: ClaudeLoginsDeps = {}): AgentLogins {
  const mint = deps.mint ?? mintClaude
  const usage = deps.usage ?? (() => readClaudeUsage({ env: ownEnv(process.env) }))
  const usageIn = deps.usageIn ?? ((env, keptIn) => readClaudeUsage({ env, keptIn }))
  const signOutIn = deps.signOutIn ?? signOutOfClaude
  const now = deps.now ?? Date.now
  /** Whether an added account's folder keeps a login: none for one signed out or whose login ended, nor for one with no folder here. */
  const addedLoginThere = (account: AgentAccount, env: NodeJS.ProcessEnv): boolean => {
    if (!isFolderAccount(account)) return false
    const folder = accountFolder(account, env)
    return folderAccountId(folder) !== undefined && !loginEnded(folder)
  }
  const ownLoginThere = (env: NodeJS.ProcessEnv): boolean => {
    if (CLAUDE_ENV_LOGINS.some(name => env[name])) return true
    const who = whoIn(ownDir(env))
    return (who.name !== undefined || who.email !== undefined) && !loginEnded(personalClaudeDir(env))
  }
  return {
    list: 'claude',
    service: 'Claude',
    envLogins: CLAUDE_ENV_LOGINS,
    installed: async () => (await probeCli('claude', ['--version'])).ok,
    ownLoginThere,
    whoIs: (account, env) => Promise.resolve(account.login === undefined ? whoIn(ownDir(env)) : isFolderAccount(account) ? whoIn(accountFolder(account, env)) : {}),
    async signOut(env) {
      await signOutOfClaude(ownEnv(env))
      // What was read of the login is not the next one's.
      rmSync(claudeUsagePath(env), { force: true })
    },
    addedLoginThere,
    planEnded(account, env) {
      if (account.login !== undefined) return addedLoginThere(account, env) && unpaid(accountFolder(account, env)) ? PLAN_ENDED : undefined
      // A login handed in by the environment is not the one kept here.
      return !CLAUDE_ENV_LOGINS.some(name => env[name]) && unpaid(ownDir(env)) ? PLAN_ENDED : undefined
    },
    async signIn(accounts, said, env) {
      // A folder no account on the list names is a sign-in's that never ended its own way (its process
      // stopped as it was cancelled): signed out there and taken away before the next one begins.
      const named = new Set(accounts.flatMap(account => (account.login !== undefined ? [account.login] : [])))
      for (const left of readdirSafe(claudeAccountsDir(env)).filter(name => !named.has(name))) {
        const leftover = join(claudeAccountsDir(env), left)
        if (folderAccountId(leftover) !== undefined) await signOutIn(folderEnv(leftover, env)).catch(() => {})
        rmSync(leftover, { recursive: true, force: true })
      }
      // A folder of its own, the login signed in there with Claude Code's own sign-in in this computer's browser.
      const login = `acct-${randomBytes(8).toString('hex')}`
      const folder = join(claudeAccountsDir(env), login)
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      // The person's parts linked in before Claude Code first starts there: it makes its own of what it finds missing, which a link never replaces.
      linkShared(folder, personalClaudeDir(env))
      const signed = await mint({
        command: 'claude auth login',
        // Blank, over this process's own: a login handed in to OpenAgent is not the one signed in here.
        env: { ...folderEnv(folder, {}), ...Object.fromEntries(CLAUDE_ENV_LOGINS.map(name => [name, ''])) },
        kept: async () => (folderAccountId(folder) !== undefined ? login : undefined),
        ...(said.onLink ? { onLink: said.onLink } : {}),
        ...(said.onRefused ? { onRefused: said.onRefused } : {}),
        ...(said.signal ? { signal: said.signal } : {}),
      })
      const drop = async () => {
        await signOutIn(folderEnv(folder, env)).catch(() => {})
        rmSync(folder, { recursive: true, force: true })
      }
      if (!signed.ok) {
        await drop()
        return { ok: false, error: signed.error }
      }
      // The browser may have been signed in to an account on the list already, the person's own among them: that one is not added twice.
      // The person's own once its login ended is none: Claude Code still says who it was, but no session can use it, and no list shows it (#3445).
      const idOf = (account: AgentAccount): string | undefined =>
        account.login === undefined ? (ownLoginThere(env) ? claudeAccountHere(env) : undefined) : isFolderAccount(account) ? folderAccountId(accountFolder(account, env)) : undefined
      const id = folderAccountId(folder)
      const listed = id !== undefined ? accounts.find(account => idOf(account) === id) : undefined
      if (listed) {
        await drop()
        return { ok: false, listed }
      }
      return { ok: true, login }
    },
    isSignInCode,
    // Logged out there, so Claude Code keeps nothing of it on this computer, and its folder taken away.
    async forget(account, env) {
      if (!isFolderAccount(account)) return
      const folder = accountFolder(account, env)
      if (!existsSync(folder)) return
      await signOutIn(folderEnv(folder, env)).catch(() => {})
      rmSync(folder, { recursive: true, force: true })
    },
    async usage(account, env, since) {
      // A reading kept from before `since` does not answer: it says nothing of what happened then.
      const keptFor = since !== undefined ? Math.min(READING_KEPT_MS, now() - since) : READING_KEPT_MS
      if (account.login !== undefined) {
        if (!addedLoginThere(account, env)) return undefined
        const folder = accountFolder(account, env)
        // Read with Claude Code started there: the person's parts linked in first, as for a turn.
        linkShared(folder, personalClaudeDir(env))
        const keptIn = join(folder, USAGE_FILE)
        const kept = keptClaudeReading(keptIn, now(), keptFor)
        if (kept) return readingWindows(kept)
        const read = await usageIn(folderEnv(folder, env), keptIn).catch(() => undefined)
        return read ? readingWindows(read) : undefined
      }
      const kept = keptClaudeReading(claudeUsagePath(env), now(), keptFor)
      if (kept) return readingWindows(kept)
      if (!ownLoginThere(env)) return undefined
      const read = await usage().catch(() => undefined)
      return read ? readingWindows(read) : undefined
    },
  }
}
