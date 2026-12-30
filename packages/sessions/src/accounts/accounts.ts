import { readFileSync } from 'node:fs'
import { configFile, writePrivate, type AgentAccount, type DriverRateWindow } from '@openagt/agent-driver'
import type { UsageWindow } from '@openagt/agent-driver'
import { ownsIt, whoseIs, type TeamCaller } from '@openagt/team'

// Where each coding agent's accounts are kept: the person's own login, which the agent keeps where it
// always does, under the name they gave it, with its limits and how full its last run said it was;
// and the accounts added beside it, which only the plugin that gives sessions its accounts
// (account-rotation, `SessionAccounts`) adds, orders and takes turns on (#2930). The person's
// terminal never changes account.
//
// One file per list and user, beside OpenAgent's own registry, readable by that user only: it may
// hold logins. The runner, the scheduler, the dashboard and that plugin read it, and only through here. A driver knows none of this: it is handed the rotation.

/** How long an account that hit a limit without saying when it frees is left alone. */
const UNSAID_LIMIT_MS = 5 * 60 * 60_000

/** The file: the accounts in the order runs try them. The person's own is the one with no login. */
interface AccountsFile {
  accounts: AgentAccount[]
}

/** The name the person's own login goes by until they give it one. */
export const OWN_NAME = 'This computer'

/** Where a list's file is: `$XDG_CONFIG_HOME/openagent-<list>-accounts.json`, else dotted under the home. */
export function accountsPath(list: string, env: NodeJS.ProcessEnv = process.env): string {
  return configFile(`openagent-${list}-accounts.json`, env)
}

/**
 * The accounts, in order, the person's own always among them: first when the file does not say
 * otherwise. The person's own is the one with no login, and there is one: another with none is no
 * account a run can use, and is left out.
 */
export function readAccounts(path: string): AgentAccount[] {
  let accounts: AgentAccount[] = []
  try {
    const file = JSON.parse(readFileSync(path, 'utf8')) as Partial<AccountsFile>
    if (Array.isArray(file.accounts)) accounts = file.accounts.filter(isAccount)
  } catch {
    // No file yet, or one that does not read: the person's own login alone.
  }
  const own = accounts.find(a => a.login === undefined)
  return own ? accounts.filter(a => a.login !== undefined || a === own) : [{ name: OWN_NAME }, ...accounts]
}

function isAccount(value: unknown): value is AgentAccount {
  if (typeof value !== 'object' || value === null) return false
  const a = value as Record<string, unknown>
  return typeof a['name'] === 'string' && (a['login'] === undefined || typeof a['login'] === 'string') && (a['accountId'] === undefined || typeof a['accountId'] === 'string')
}

/** The file as `change` leaves the accounts read now: written whole, then moved over the old one. */
export function changeAccounts(change: (accounts: AgentAccount[]) => AgentAccount[], path: string): AgentAccount[] {
  const accounts = change(readAccounts(path))
  writePrivate(path, `${JSON.stringify({ accounts } satisfies AccountsFile, null, 2)}\n`)
  return accounts
}

/** Why `name` cannot name an account: empty, or another account has it. */
export function nameRefused(name: string, accounts: AgentAccount[]): string | undefined {
  const said = name.trim()
  if (said === '') return 'An account needs a name.'
  if (accounts.some(a => a.name.toLowerCase() === said.toLowerCase())) return `There is an account named ${said} already.`
  return undefined
}





/** Move a preferred account to the front of a list without changing the others' order. */
export function preferredFirst<T extends { name: string }>(accounts: T[], prefer: string | undefined): T[] {
  const preferred = accounts.find(account => account.name === prefer)
  return preferred ? [preferred, ...accounts.filter(account => account !== preferred)] : accounts
}

/** Whether a limit keeps the account out now. */
export function isLimited(account: AgentAccount, now: number): boolean {
  return account.limitedUntil !== undefined && account.limitedUntil > now
}




/**
 * The accounts with `name` kept out until `until`, or for a few hours when the limit said no time;
 * hit `now`. `refused`: its agent refused it, as it said, rather than a limit: kept out for those
 * few hours the same, since a payment that was late may have gone through by then.
 */
export function markLimited(name: string, until: number | undefined, now: number, path: string, refused?: string): AgentAccount[] {
  return changeAccounts(
    accounts =>
      accounts.map(a => {
        if (a.name !== name) return a
        const { refused: _was, ...rest } = a
        return { ...rest, limitedUntil: until !== undefined && until > now ? until : now + UNSAID_LIMIT_MS, limitedAt: now, ...(refused !== undefined ? { refused } : {}) }
      }),
    path,
  )
}

/** The accounts with `name` no longer kept out: its agent says it has room again (a new plan, a limit lifted early). */
export function markFree(name: string, path: string): AgentAccount[] {
  return changeAccounts(
    accounts =>
      accounts.map(a => {
        if (a.name !== name) return a
        const { limitedUntil: _until, limitedAt: _at, refused: _refused, ...free } = a
        return free
      }),
    path,
  )
}

/** The accounts with `name`'s windows as a turn just said them. */
export function noteWindows(name: string, windows: DriverRateWindow[], now: number, path: string): AgentAccount[] {
  return changeAccounts(accounts => accounts.map(a => (a.name === name ? { ...a, windows, windowsAt: now } : a)), path)
}

/** How long until `until`, in words: "3 h 20 min", "12 min", "less than a minute". */
export function freesIn(until: number, now: number): string {
  const minutes = Math.ceil((until - now) / 60_000)
  if (minutes < 1) return 'less than a minute'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours >= 48) return `${Math.round(hours / 24)} days`
  return hours === 0 ? `${rest} min` : rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/** An account as a page shows it: everything but its login. On a machine shared by a team, whose it is in words (`of`), and whether the caller may change it (`mine`). */
export type ShownAccount = Omit<AgentAccount, 'login'> & { own: boolean; of?: string; mine?: boolean }

/** `accounts` as a page shows them, in their order: the ones `caller`'s sessions may take ({@link accountsOf}). */
export function shownAccounts(accounts: AgentAccount[], caller?: TeamCaller): ShownAccount[] {
  return accounts.map(({ login, ...rest }) => ({ ...rest, own: login === undefined, ...(caller ? { of: whoseIs(caller, rest), mine: ownsIt(caller, rest) } : {}) }))
}

/** Whether a reading has room: it says at least one window, and none of them used up and not reset by `now`. A single model's own week (`seven_day_opus`) is left out: the account's other models run on. */
export function readingHasRoom(windows: readonly UsageWindow[], now: number): boolean {
  const account = windows.filter(window => !window.window.startsWith('seven_day_'))
  return account.length > 0 && !account.some(window => window.percentUsed >= 100 && (window.resetsAt === undefined || window.resetsAt > now))
}



