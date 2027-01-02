import { useMemo } from 'react'
import { usageLeft, usePolled, type ModuleHost } from '@openagt/ui/module'
import type { AccountLimit, ProviderLogin, UsageWindow } from '@openagt/agent-driver/browser'
import { server } from './reads.js'
import { useReadingAgain } from './reading-again.js'

// A list's accounts as the menu under the message box and other packages' pages (`parts/accounts.ts`) show them: in the order
// sessions try them, each by its name, how full it is and whether a limit keeps it out. Read off the
// server part's `list` and `usage`, what the accounts card reads too: the one that resets first
// first, before it the one the Default profile starts on ({@link pickedFirst}), or, in a menu that picks one, the
// session's own pick, or its profile's ({@link startingOn}).

/** One of an account's usage windows, by how long it lasts. */
export interface AccountWindow {
  /** The window as the agent's reading names it: `seven_day`. */
  window: string
  /** `5 h`, `week`, `month`. */
  label: string
  /** How much of it is gone, 0-100. */
  percent: number
  /** When it resets, epoch ms, when the reading said. */
  resetsAt?: number
}

/** One account as the menu and those pages show it. */
export interface AccountRow {
  /** The account as the list names it: what a command takes. */
  id: string
  /** Its name as shown: the person's own goes by the agent's name for them until they give it one. */
  name: string
  /** The person's own login, which the agent keeps. */
  own: boolean
  /** When an added one was added. */
  added?: string
  /** Its plan, by its service's own word. */
  plan?: string
  /** Whose it is, in words ("@brillout's"), where it is shared with the person and not theirs. */
  sharedBy?: string
  /** The person's own, and the agent has no such login: sessions skip it while another account is there. */
  signedOut?: true
  /** How full it is, shortest window first; none when nothing said it yet. */
  windows: AccountWindow[]
  /** When those were said, epoch ms, when not now: an added Claude account is known from its last session. */
  asOf?: number
  /** Until when a limit keeps it out, epoch ms. */
  limitedUntil?: number
  /** Its agent refused it, rather than a limit keeping it out until then: what the agent said. */
  refused?: string
  /** `next`: the one the next session starts on; `limited`: a limit keeps it out. */
  state?: 'next' | 'limited'
  /** Each login it holds, for an agent whose account holds one at each of several providers, and what keeps it out at one of those: for that provider's models alone ({@link startingOn}). */
  logins?: readonly ProviderLogin[]
  limits?: Readonly<Record<string, AccountLimit>>
}

export interface AccountsView {
  accounts: AccountRow[]
  /** When it was read, so "resets in 2 h" is counted from the same now. */
  now: number
  /** Each account holds a login at each of several providers: with none picked a session is on the first of them, and the models are the account's own. */
  ofProviders?: true
}

/** An account as `list` says it. */
interface Listed {
  name: string
  who?: string
  signedOut?: true
  own: boolean
  added?: string
  /** Whose it is, in words ("@brillout's"), and whether that is the caller, on a computer shared by a team; unsaid on a computer of one person. */
  of?: string
  mine?: boolean
  limitedUntil?: number
  refused?: string
  limits?: Record<string, AccountLimit>
  signedInAs?: { plan?: string; logins?: ProviderLogin[] }
  /** The person's Default profile starts sessions on it. */
  picked?: true
}

/** A list with the account the Default profile starts sessions on first, as they try them. */
export function pickedFirst<T extends { picked?: true }>(listed: readonly T[]): T[] {
  return [...listed.filter(account => account.picked), ...listed.filter(account => !account.picked)]
}

/** How full an account is, as `usage` says it. */
interface Used {
  name: string
  windows: UsageWindow[]
  at?: number
}

/** What a window is called by how long it lasts. */
const LABELS: Record<string, string> = { five_hour: '5 h', seven_day: 'week', thirty_day: 'month' }

/** How often a list is asked again. */
const SELDOM_MS = 30_000

/** An account's windows as `usage` says them, as the rows show them: by how long each lasts, shortest first. */
export function accountWindows(windows: readonly UsageWindow[]): AccountWindow[] {
  return windows.flatMap(window => (LABELS[window.window] !== undefined ? [{ window: window.window, label: LABELS[window.window]!, percent: window.percentUsed, ...(window.resetsAt !== undefined ? { resetsAt: window.resetsAt } : {}) }] : []))
}

/** A list's rows, from what `list` and `usage` answered for it. */
export function accountRows(listed: readonly Listed[], used: readonly Used[], now: number): AccountRow[] {
  return inOrder(listed.map((account): AccountRow => {
    const usage = used.find(one => one.name === account.name)
    return {
      id: account.name,
      name: account.who ?? account.name,
      own: account.own,
      ...(account.added !== undefined ? { added: account.added } : {}),
      ...(account.signedInAs?.plan !== undefined ? { plan: account.signedInAs.plan } : {}),
      ...(account.mine === false && account.of !== undefined ? { sharedBy: account.of } : {}),
      ...(account.signedOut ? { signedOut: true as const } : {}),
      windows: accountWindows(usage?.windows ?? []),
      ...(usage?.at !== undefined ? { asOf: usage.at } : {}),
      ...keptOut(account, now),
      ...(account.signedInAs?.logins !== undefined ? { logins: account.signedInAs.logins } : {}),
      ...(account.limits !== undefined ? { limits: account.limits } : {}),
    }
  }))
}

/** What keeps an account out now, where a limit or its agent's refusal does. */
const keptOut = ({ limitedUntil, refused }: AccountLimit, now: number): Pick<AccountRow, 'limitedUntil' | 'refused'> => (limitedUntil !== undefined && limitedUntil > now ? { limitedUntil, ...(refused !== undefined ? { refused } : {}) } : {})

/** The rows as sessions try them in that order: which one the next session starts on, and which a limit keeps out. */
function inOrder(accounts: readonly AccountRow[]): AccountRow[] {
  const rows = accounts.map(({ state: _was, ...row }): AccountRow => row)
  // The first free one is the one a session takes; with one account there is no order to say.
  if (rows.length > 1) {
    const free = rows.filter(row => row.limitedUntil === undefined && (!row.signedOut || rows.every(other => other.own)))
    for (const row of rows) if (row.limitedUntil !== undefined) row.state = 'limited'
    if (free[0]) free[0].state = 'next'
  }
  return rows
}

/**
 * The accounts as a session that starts on `account` tries them: that one first, where it is there.
 * `only`: the ones it takes at all, by their names, every one when it names none. With none of them
 * there it takes no account, and `missing` names them: such a session does not start. `model`: what
 * keeps an account of several logins out is what does at the provider of that model.
 */
export function startingOn(view: AccountsView, account: string | undefined, only: readonly string[] = [], model?: string): AccountsView & { missing?: readonly string[] } {
  const provider = view.ofProviders ? model?.slice(0, model.indexOf('/')) : undefined
  const accounts = (only.length > 0 ? view.accounts.filter(one => only.includes(one.id)) : view.accounts).map(one => (provider !== undefined ? { ...one, ...keptOut(one.limits?.[provider] ?? {}, view.now) } : one))
  if (accounts.length === 0 && only.length > 0) return { ...view, accounts: [], missing: only }
  return { ...view, accounts: inOrder([...accounts.filter(one => one.id === account), ...accounts.filter(one => one.id !== account)]) }
}

/**
 * Every list's accounts (`claude`, `codex`, `opencode`), none asked while `on` is off. Who the
 * accounts are and which one sessions take first (`list`) is read apart from how full each is
 * (`usage`), which asks each account's usage and takes seconds: the launcher's line names the
 * account with the model from the list alone, and its menu adds how full each is once that is in.
 * Elsewhere the rows wait for both, so a bar is never drawn empty. `known`: the list answered, or
 * could not be read.
 */
export function useAllAccounts(
  host: Pick<ModuleHost, 'callComputer'>,
  on = true,
  launcher = false,
): { views: Record<string, AccountsView> | undefined; known: boolean; recheck: () => Promise<void> } {
  // The launcher's are this page's alone (#2478: each teammate's own order); elsewhere kept for the next visit too.
  const keep = (read: string) => (launcher ? { remember: `sessions:launcher-${read}` } : { remember: `sessions:${read}`, stored: true as const })
  const listed = usePolled<Record<string, unknown> | undefined>(on ? () => server(host).list({}) : null, undefined, SELDOM_MS, [on], keep('accounts'))
  const used = usePolled<Record<string, unknown> | undefined>(on ? () => server(host).usage({}) : null, undefined, SELDOM_MS, [on], keep('usage'))
  useReadingAgain(used.value, used.reload)
  const views = useMemo(() => {
    if (listed.value === undefined || (!launcher && used.value === undefined)) return undefined
    const now = Date.now()
    const lists = Object.keys(listed.value).filter(list => list !== 'notInstalled' && list !== 'ofProviders')
    const ofProviders = (listed.value['ofProviders'] ?? []) as string[]
    // The launcher's picks, and a profile's, go over the Default profile's there ({@link startingOn}), `Automatic` too: its account is not first by itself.
    const inTurn = (list: string): Listed[] => (launcher ? ((listed.value![list] ?? []) as Listed[]) : pickedFirst((listed.value![list] ?? []) as Listed[]))
    return Object.fromEntries(lists.map(list => [list, { accounts: accountRows(inTurn(list), (used.value?.[list] ?? []) as Used[], now), now, ...(ofProviders.includes(list) ? { ofProviders: true as const } : {}) }]))
  }, [listed.value, used.value, launcher])
  return {
    views,
    known: listed.value !== undefined || listed.failing,
    // Each account a limit keeps out asked again now: the list says the ones it freed.
    recheck: async () => {
      await server(host).recheck({})
      await Promise.all([listed.reload(), used.reload()])
    },
  }
}

/** One list's accounts, as {@link useAllAccounts} reads them. */
export function useAccounts(host: ModuleHost, list: string | undefined, on = true): AccountsView | undefined {
  const { views } = useAllAccounts(host, on && list !== undefined)
  return list !== undefined ? views?.[list] : undefined
}

/** The accounts a session can take: the person's own is left out when the agent has no such login and another account is there. */
export function sessionAccounts(view: AccountsView): AccountRow[] {
  const there = view.accounts.filter(account => !account.signedOut)
  return there.length > 0 ? there : view.accounts
}

/** The longest window an account says, the one its bar shows: the week, or Codex's month. */
export function longest(account: AccountRow): AccountWindow | undefined {
  return account.windows[account.windows.length - 1]
}

/** How much of an account is left, by its longest window: in words ("84% left", or "limited" while a limit keeps it out, "refused" while its agent's refusal does), and how much is used, 0-100, for a ring; neither before anything said it. */
export interface AccountUse {
  left: string | undefined
  share: number | undefined
}

/** How much of `account` is left, as the menu and the box's menu button say it. */
export function accountUse(account: AccountRow): AccountUse {
  const window = longest(account)
  if (account.limitedUntil !== undefined) return { left: account.refused !== undefined ? 'refused' : 'limited', share: 100 }
  return window !== undefined ? { left: `${usageLeft(window.percent)}% left`, share: window.percent } : { left: undefined, share: undefined }
}

/**
 * The account a session takes first: the first with room, as the rotation skips one a limit
 * keeps out (#2762), the accounts card's "next in line"; the first of all when every one is at its limit,
 * or there is one.
 */
export function takenAccount(view: AccountsView): AccountRow | undefined {
  const accounts = sessionAccounts(view)
  return accounts.find(account => account.state === 'next') ?? accounts[0]
}

/** The account a session takes first, as the launcher's line says it: its name, and how much of it is left. */
export function firstAccount(view: AccountsView | undefined): ({ name: string } & AccountUse) | undefined {
  const first = view && takenAccount(view)
  return first && { name: first.name, ...accountUse(first) }
}

/** How long until `until`: "12 min", "2 h 10 min", and from a day on, in days: "2 days". */
export function timeUntil(until: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000))
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours >= 24) {
    const days = Math.round(hours / 24)
    return days === 1 ? '1 day' : `${days} days`
  }
  return hours === 0 ? `${rest} min` : rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/** Why a limit, or its agent's refusal, keeps an account out until `until`, and how long still: "limited, resets in 2 h", "refused, next try in 1 h". */
export function keptOutWords({ limitedUntil, refused }: { limitedUntil: number; refused?: string | undefined }, now: number): string {
  return `${refused !== undefined ? 'refused, next try' : 'limited, resets'} in ${timeUntil(limitedUntil, now)}`
}

/** The day an account was added, as a page says it: "Dec 20, 2026". */
export const dayAdded = (added: string): string => new Date(added).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
