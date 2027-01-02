import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { configFile, writePrivate, type AccountLimit, type AgentAccount, type DriverRateWindow, type UsageWindow } from '@openagt/agent-driver'
import { inTurnFor, mayRemove, ownedFor, ownsIt, sameLogin, whoseIs, type TeamCaller } from '@openagt/team'

// The accounts an agent's sessions may use, when a person has more than one: their own login, which the
// agent keeps where it always does, and the ones added beside it. What an added account's login is,
// and how a turn runs on it, is the agent's own (`AgentProvider.accounts`, and its driver): the list,
// its order, and the next free one taking over at a limit are the same for all. The person's
// terminal never changes account.
//
// One file per list and user, beside OpenAgent's own registry, readable by that user only: it may
// hold logins. The runner, the scheduler and the dashboard read it, and only through here. A driver knows none of this: it is handed the rotation (`rotation.ts`).

/** How long an account that hit a limit without saying when it frees is left alone. */
const UNSAID_LIMIT_MS = 5 * 60 * 60_000

/** The file: the accounts in the order they were added. The person's own is the one with no login. */
interface AccountsFile {
  accounts: AgentAccount[]
}

/** The name the person's own login goes by until they give it one. */
export const OWN_NAME = 'This computer'

const fileName = (list: string): string => `openagent-${list}-accounts.json`

/** Where a list's file is: `$XDG_CONFIG_HOME/openagent-<list>-accounts.json`, else dotted under the home. */
export function accountsPath(list: string, env: NodeJS.ProcessEnv = process.env): string {
  return configFile(fileName(list), env)
}

/** The person's own login while the file says nothing of it. OpenCode's is the whole team's on a computer shared by one, until its owner stops sharing it: it has the free models, which need nobody's login. */
const ownAtFirst = (path: string): AgentAccount => ({ name: OWN_NAME, ...(basename(path).endsWith(fileName('opencode')) ? { shared: true as const } : {}) })

/**
 * The accounts, in order, the person's own always among them: first when the file does not say
 * otherwise. The person's own is the one with no login, and there is one: another with none is no
 * account a session can use, and is left out.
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
  return own ? accounts.filter(a => a.login !== undefined || a === own) : [ownAtFirst(path), ...accounts]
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

/** An added account, last in the order, with who it is when that is known, and whose (`owner`, on a computer shared by a team). Refused when the name is taken or empty. */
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

/** Move a preferred account to the front of a list without changing the others' order. */
export function preferredFirst<T extends { name: string }>(accounts: T[], prefer: string | undefined): T[] {
  const preferred = accounts.find(account => account.name === prefer)
  return preferred ? [preferred, ...accounts.filter(account => account !== preferred)] : accounts
}

/** Whether a limit keeps the account out now. */
export function isLimited(account: AgentAccount, now: number): boolean {
  return account.limitedUntil !== undefined && account.limitedUntil > now
}

/** An account as a session on a model of `provider` finds it: what keeps it out there ({@link AgentAccount.limits}), for an agent whose account holds a login at each of several. As it is where no provider is said. */
export function atProvider(account: AgentAccount, provider: string | undefined): AgentAccount {
  return provider === undefined ? account : { ...account, ...account.limits?.[provider] }
}

/**
 * The accounts that have a login: the person's own is on the list whether or not the agent has one,
 * and an added one whose login is gone (`addedThere`) too, and a session on one it does not have dies
 * at once, while the next account is free. With no account that has one the list stays: the session
 * says what is wrong.
 */
export function withLogin(accounts: AgentAccount[], ownThere: boolean, addedThere: (account: AgentAccount) => boolean = () => true): AgentAccount[] {
  const there = accounts.filter(a => (a.login === undefined ? ownThere : addedThere(a)))
  return there.length > 0 ? there : accounts
}

/** The accounts a session may use, in the order given: the ones its agent profile ticks (`only`), all of them when it ticks none. None where none of those ticked is there: a session never takes an account that was left out (#3453). */
export function usableAccounts(accounts: AgentAccount[], only: readonly string[] | undefined): AgentAccount[] {
  return only === undefined ? accounts : accounts.filter(a => only.includes(a.name))
}

/** Why a session on `agent` cannot go here: its agent profile, `profile` where its name is known, ticks only accounts this computer does not have. */
export function noneTicked(agent: string, only: readonly string[], profile?: string): string {
  return `This computer has none of the ${agent} accounts ticked in ${profile !== undefined ? `the agent profile ${profile}` : "this session's agent profile"}: ${only.join(', ')}. Tick one it has in Settings › Agent profiles.`
}

/** The account a session uses: `prefer` when it is free, else the first free one in the order. None when every one is at a limit. */
export function pickAccount(accounts: AgentAccount[], now: number, prefer?: string): AgentAccount | undefined {
  const preferred = prefer !== undefined ? accounts.find(a => a.name === prefer && !isLimited(a, now)) : undefined
  return preferred ?? accounts.find(a => !isLimited(a, now))
}

/**
 * The accounts with `name` kept out until `until`, or for a few hours when the limit said no time;
 * hit `now`. `refused`: its agent refused it, as it said, rather than a limit: kept out for those
 * few hours the same, since a payment that was late may have gone through by then. `provider`: only
 * its login there is, its others go on ({@link AgentAccount.limits}).
 */
export function markLimited(name: string, until: number | undefined, now: number, path: string, refused?: string, provider?: string): AgentAccount[] {
  const limit: AccountLimit = { limitedUntil: until !== undefined && until > now ? until : now + UNSAID_LIMIT_MS, limitedAt: now, ...(refused !== undefined ? { refused } : {}) }
  return changeAccounts(
    accounts =>
      accounts.map(a => {
        if (a.name !== name) return a
        if (provider !== undefined) return { ...a, limits: { ...a.limits, [provider]: limit } }
        const { refused: _was, ...rest } = a
        return { ...rest, ...limit }
      }),
    path,
  )
}

/** The accounts with `name` no longer kept out: its agent says it has room again (a new plan, a limit lifted early). `provider`: no longer there alone, as it is signed in to anew. */
export function markFree(name: string, path: string, provider?: string): AgentAccount[] {
  return changeAccounts(
    accounts =>
      accounts.map(a => {
        if (a.name !== name) return a
        if (provider !== undefined) return { ...a, limits: Object.fromEntries(Object.entries(a.limits ?? {}).filter(([id]) => id !== provider)) }
        const { limitedUntil: _until, limitedAt: _at, refused: _refused, limits: _limits, ...free } = a
        return free
      }),
    path,
  )
}

/** The accounts with `name`'s windows as a turn just said them. */
export function noteWindows(name: string, windows: DriverRateWindow[], now: number, path: string): AgentAccount[] {
  return changeAccounts(accounts => accounts.map(a => (a.name === name ? { ...a, ...resetOf(windows), windows, windowsAt: now } : a)), path)
}

/** When the limit that counts for an account's place in the order resets, where `windows` says it: its week's, or its month's for a plan with no week. Not the 5 hours': what is left of those is back the same day. */
function resetOf(windows: readonly UsageWindow[]): Pick<AgentAccount, 'resetsAt'> {
  const resetsAt = (windows.find(one => one.window === 'seven_day') ?? windows.find(one => one.window === 'thirty_day'))?.resetsAt
  return resetsAt !== undefined ? { resetsAt } : {}
}

/** Two readings of one reset this close are the same: one says it to the second, another to the minute. */
const SAME_RESET_MS = 60_000

/**
 * What an account's place in the order goes by ({@link accountsFor}), as its agent says it now: when
 * it resets and its plan. Written only where it changed, as an open page asks every few seconds.
 */
export function notePlace(name: string, windows: readonly UsageWindow[], plan: string | undefined, path: string): void {
  const account = readAccounts(path).find(a => a.name === name)
  if (!account) return
  const said = { ...resetOf(windows), ...(plan !== undefined ? { plan } : {}) }
  const moved = said.resetsAt !== undefined && Math.abs(said.resetsAt - (account.resetsAt ?? 0)) > SAME_RESET_MS
  if (moved || (said.plan !== undefined && said.plan !== account.plan)) changeAccounts(accounts => accounts.map(a => (a.name === name ? { ...a, ...said } : a)), path)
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

/**
 * The accounts as a page shows them: everything but the logins. On a computer shared by a team,
 * only the caller's and the shared ones, in the order their sessions try them ({@link accountsFor}),
 * each saying whose it is in words (`of`), whether the caller may change it (`mine`) and take it off (`removable`).
 */
export type ShownAccount = Omit<AgentAccount, 'login'> & { own: boolean; of?: string; mine?: boolean; removable?: true }

export function shownAccounts(accounts: AgentAccount[], caller?: TeamCaller, now?: number): ShownAccount[] {
  return accountsFor(accounts, caller, now).map(({ login, ...rest }) => ({ ...rest, own: login === undefined, ...(caller ? { of: whoseIs(caller, rest), mine: ownsIt(caller, rest), ...(mayRemove(caller, rest) ? { removable: true as const } : {}) } : {}) }))
}

/** An added account that only other people's sessions use. */
export interface OthersAccount {
  name: string
  /** Whose, in words: "@brillout's". */
  of: string
  added?: string
}

/** The added accounts that only other people's sessions use, for an owner of the team: each on this computer is theirs to see and to take off (#3467). None for a member. */
export function othersAccounts(accounts: readonly AgentAccount[], caller: TeamCaller | undefined): OthersAccount[] {
  if (!caller?.owner) return []
  return accounts.filter(account => account.login !== undefined && !ownedFor(caller, account)).map(account => ({ name: account.name, of: whoseIs(caller, account), ...(account.added !== undefined ? { added: account.added } : {}) }))
}

/** The accounts `person`, a teammate, added. */
export const addedBy = (person: string, accounts: readonly AgentAccount[]): AgentAccount[] => accounts.filter(account => account.login !== undefined && account.owner !== undefined && sameLogin(account.owner, person))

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
 * The accounts a session started for `caller` may use, in the order it tries them: theirs, then the
 * ones teammates share ({@link inTurnFor}), each in turn by {@link firstToReset}. A teammate's
 * account is taken only when all of the caller's own are at a limit (or past their line, for
 * unattended work). All of them with no caller.
 */
export function accountsFor(accounts: AgentAccount[], caller: TeamCaller | undefined, now: number = Date.now()): AgentAccount[] {
  return inTurnFor(caller, firstToReset(accounts, now), account => account)
}

/**
 * The accounts, the one that resets first first (#3418): what is left of an account is lost as it
 * resets. One with no reset to come known goes after them: its week begins with its next session, or
 * nothing said it yet. A free plan goes after every paid one, whenever it resets: its agent offers
 * it few of its models. In the order given where two are alike.
 */
function firstToReset(accounts: readonly AgentAccount[], now: number): AgentAccount[] {
  const free = (account: AgentAccount): number => (account.plan?.toLowerCase() === 'free' ? 1 : 0)
  const resets = (account: AgentAccount): number => (account.resetsAt !== undefined && account.resetsAt > now ? account.resetsAt : Number.MAX_VALUE)
  return [...accounts].sort((a, b) => free(a) - free(b) || resets(a) - resets(b))
}

/** Whether the person added an account to `list` beside the login its agent keeps. */
export function hasAddedAccount(list: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return readAccounts(accountsPath(list, env)).some(account => account.login !== undefined)
}
