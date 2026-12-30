import { useMemo } from 'react'
import { quotaLeft, usePolled, type ModuleHost } from '@openagt/ui/module'
import type { UsageWindow } from '@openagt/agent-driver/browser'
import { server } from './reads.js'
import { useReadingAgain } from './reading-again.js'

// A list's accounts as the menu under the message box and other packages' pages (`parts/accounts.ts`) show them: in the order
// runs try them, each by its name, how full it is and whether a limit keeps it out. Read off the
// server part's `list` and `usage`, what the accounts card reads too: the one the Default profile
// starts on first. A session's own pick, and a profile's, is put first here ({@link startingOn}).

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
  /** Whose it is, in words ("@brillout's"), where it is shared with the person and not theirs. */
  sharedBy?: string
  /** The person's own, and the agent has no such login: runs skip it while another account is there. */
  loggedOut?: true
  /** How full it is, shortest window first; none when nothing said it yet. */
  windows: AccountWindow[]
  /** When those were said, epoch ms, when not now: an added Claude account is known from its last run. */
  asOf?: number
  /** Until when a limit keeps it out, epoch ms. */
  limitedUntil?: number
  /** Its agent refused it, rather than a limit keeping it out until then: what the agent said. */
  refused?: string
  /** `in-use`: the first one a run takes now; `next`: the one after it; `limited`: a limit keeps it out. */
  state?: 'in-use' | 'next' | 'limited'
}

export interface AccountsView {
  accounts: AccountRow[]
  /** When it was read, so "resets in 2 h" is counted from the same now. */
  now: number
}

/** An account as `list` says it. */
interface Listed {
  name: string
  who?: string
  signedOut?: true
  own: boolean
  /** Whose it is, in words ("@brillout's"), and whether that is the caller, on a machine shared by a team; unsaid on a machine of one person. */
  of?: string
  mine?: boolean
  limitedUntil?: number
  refused?: string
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
      ...(account.mine === false && account.of !== undefined ? { sharedBy: account.of } : {}),
      ...(account.signedOut ? { loggedOut: true as const } : {}),
      windows: accountWindows(usage?.windows ?? []),
      ...(usage?.at !== undefined ? { asOf: usage.at } : {}),
      ...(account.limitedUntil !== undefined && account.limitedUntil > now ? { limitedUntil: account.limitedUntil, ...(account.refused !== undefined ? { refused: account.refused } : {}) } : {}),
    }
  }))
}

/** The rows as runs try them in that order: which one a run takes now, and which after it. */
function inOrder(accounts: readonly AccountRow[]): AccountRow[] {
  const rows = accounts.map(({ state: _was, ...row }): AccountRow => row)
  // The first free one is the one a run takes; with one account there is no order to say.
  if (rows.length > 1) {
    const free = rows.filter(row => row.limitedUntil === undefined && (!row.loggedOut || rows.every(other => other.own)))
    for (const row of rows) if (row.limitedUntil !== undefined) row.state = 'limited'
    if (free[0]) free[0].state = 'in-use'
    if (free[1]) free[1].state = 'next'
  }
  return rows
}

/**
 * The accounts as a session that starts on `account` tries them: that one first, where it is there.
 * `only`: the ones it takes at all, by their names; every one where it has none of them.
 */
export function startingOn(view: AccountsView, account: string | undefined, only: readonly string[] = []): AccountsView {
  const taken = view.accounts.filter(one => only.includes(one.id))
  const accounts = taken.length > 0 ? taken : view.accounts
  return { ...view, accounts: inOrder([...accounts.filter(one => one.id === account), ...accounts.filter(one => one.id !== account)]) }
}

/**
 * Every list's accounts (`claude`, `codex`), none asked while `on` is off. Who the
 * accounts are and which one runs take first (`list`) is read apart from how full each is
 * (`usage`), which asks each account's quota and takes seconds: the launcher's line names the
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
    const lists = Object.keys(listed.value).filter(list => list !== 'notInstalled')
    return Object.fromEntries(lists.map(list => [list, { accounts: accountRows((listed.value![list] ?? []) as Listed[], (used.value?.[list] ?? []) as Used[], now), now }]))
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

/** The accounts a run can take: the person's own is left out when the agent has no such login and another account is there. */
export function runAccounts(view: AccountsView): AccountRow[] {
  const there = view.accounts.filter(account => !account.loggedOut)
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
  return window !== undefined ? { left: `${quotaLeft(window.percent)}% left`, share: window.percent } : { left: undefined, share: undefined }
}

/**
 * The account a run takes first: the first with room, as the rotation skips one a limit
 * keeps out (#2762), the accounts card's "in use"; the first of all when every one is at its limit,
 * or there is one.
 */
export function takenAccount(view: AccountsView): AccountRow | undefined {
  const accounts = runAccounts(view)
  return accounts.find(account => account.state === 'in-use') ?? accounts[0]
}

/** The account a run takes first, as the launcher's line says it: its name, and how much of it is left. */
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

/**
 * A used up window, as a limit is said: when it resets, the one that frees last where several are
 * full (#2535). The longest window, the one a bar or a ring shows, is "used up, resets in 3 days"; a
 * shorter one says its name: "5 h used up, resets in 2 h". Shortest first, as an account's are.
 */
export function fullWords(windows: readonly AccountWindow[], now: number): string | undefined {
  const full = windows.filter(window => window.percent >= 100 && window.resetsAt !== undefined && window.resetsAt > now)
  const last = full.reduce<(typeof full)[number] | undefined>((latest, window) => (latest === undefined || window.resetsAt! > latest.resetsAt! ? window : latest), undefined)
  if (last === undefined) return undefined
  return `${last === windows[windows.length - 1] ? 'used up' : `${last.label} used up`}, resets in ${timeUntil(last.resetsAt!, now)}`
}

/** Why a limit, or its agent's refusal, keeps an account out until `until`, and how long still: "limited, resets in 2 h", "refused, tried again in 1 h". */
export function keptOutWords({ limitedUntil, refused }: { limitedUntil: number; refused?: string | undefined }, now: number): string {
  return `${refused !== undefined ? 'refused, tried again' : 'limited, resets'} in ${timeUntil(limitedUntil, now)}`
}
