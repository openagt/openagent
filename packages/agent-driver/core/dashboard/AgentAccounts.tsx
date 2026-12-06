import { useState, type ReactNode } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { MenuTick, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, Facts, cn, useModuleHost } from '@openagt/ui/module'
import { AccountBar } from './account-bar.js'
import { longest, runAccounts, useAllAccounts, type AccountRow, type AccountsView, type AccountWindow } from './accounts.js'
import { ClaudeLogo, CodexLogo } from './logos.js'

// The accounts runs use, per coding agent, where the run's own places show them: the agent's part
// of the agent menu under the message box (which one is first), and the usage card (how full each
// account is). Adding and removing them is the accounts card's.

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

/** The time a reading was taken, as a clock says it: "2:14 PM". */
function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  })
}

/**
 * A full window, as a limit is said: when it resets, the one that frees last where several are
 * full (#2535). The longest window, the one a bar or a ring shows, is "full, resets in 3 days"; a
 * shorter one says its name: "5 h full, resets in 2 h". Shortest first, as an account's are.
 */
export function fullWords(windows: readonly AccountWindow[], now: number): string | undefined {
  const full = windows.filter(window => window.percent >= 100 && window.resetsAt !== undefined && window.resetsAt > now)
  const last = full.reduce<(typeof full)[number] | undefined>((latest, window) => (latest === undefined || window.resetsAt! > latest.resetsAt! ? window : latest), undefined)
  if (last === undefined) return undefined
  return `${last === windows[windows.length - 1] ? 'full' : `${last.label} full`}, resets in ${timeUntil(last.resetsAt!, now)}`
}

/** How the account stands, in a line: at a limit or a full window, when that resets; else how full its longest window is, "62% this week", with when an added one's was said. */
function usageWords(account: AccountRow, now: number): ReactNode {
  if (account.state === 'limited' && account.limitedUntil !== undefined) return `limited, resets in ${timeUntil(account.limitedUntil, now)}`
  const full = fullWords(account.windows, now)
  if (full !== undefined) return full
  const window = longest(account)
  if (window === undefined) return account.own ? undefined : 'not used yet'
  return <Facts facts={[`${Math.round(window.percent)}% ${window.label === '5 h' ? 'of 5 h' : `this ${window.label}`}`, account.asOf !== undefined && `as of ${clock(account.asOf)}`]} />
}

/**
 * An agent's accounts in its part of the agent menu, under its models: the one its runs take
 * first checked, how full each is, and adding one. A pick keeps the menu open, so the check is
 * seen to move. The small press beside the heading asks the agent again, now, whether an account
 * said limited still is: a limit can go before its time (a bigger plan). It turns while it asks.
 */
export function AgentAccountItems({ view, onPick, onAdd, onRecheck }: { view: AccountsView; onPick: (account: string) => void; onAdd: () => void; onRecheck: () => Promise<void> }) {
  const [checking, setChecking] = useState(false)
  const recheck = (): void => {
    if (checking) return
    setChecking(true)
    void onRecheck()
      .catch(() => {})
      .finally(() => setChecking(false))
  }
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <div className="flex items-center justify-between">
          <DropdownMenuLabel>Accounts</DropdownMenuLabel>
          <DropdownMenuItem closeOnClick={false} onClick={recheck} aria-label="Check the accounts again" title="Check the accounts again: whether a limit is still there" aria-busy={checking} className="mr-1 w-auto shrink-0 p-1.5">
            <RefreshCw className={cn('h-3.5 w-3.5 opacity-70', checking && 'animate-spin')} aria-hidden />
          </DropdownMenuItem>
        </div>
        {runAccounts(view).map((account, i) => (
          <DropdownMenuItem key={account.id} closeOnClick={false} onClick={() => onPick(account.id)}>
            <span className="flex-1 truncate">{account.name}</span>
            <span className="text-xs text-muted-foreground">{account.state === 'limited' ? 'limited' : longest(account) !== undefined ? `${Math.round(longest(account)!.percent)}%` : ''}</span>
            <MenuTick on={i === 0} />
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={onAdd}>
          <Plus className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
          Add account…
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </>
  )
}

/**
 * The lists the usage card shows, each account by its agent's mark, so a Claude account is told
 * from a Codex one (#2535). The person's own Claude login is the card's bar, so only the added
 * ones are rows; Codex has no bar, so each of its accounts is one, the person's own too.
 */
const USAGE_LISTS = [
  { list: 'claude', label: 'Claude', Logo: ClaudeLogo, ownIsTheBar: true },
  { list: 'codex', label: 'Codex', Logo: CodexLogo, ownIsTheBar: false },
] as const

/** The usage card's rows for the accounts, under the person's own bar: shown only when there are some. */
export function AccountsUsage() {
  const { views } = useAllAccounts(useModuleHost())
  const rows = USAGE_LISTS.flatMap(({ list, label, Logo, ownIsTheBar }) => {
    const view = views?.[list]
    // The person's own login logged out is no account a run takes.
    const shown = (view?.accounts ?? []).filter(account => !(account.own && (ownIsTheBar || account.loggedOut)))
    return shown.map(account => ({ key: `${list}:${account.id}`, label, Logo, account, now: view!.now }))
  })
  if (rows.length === 0) return null
  return (
    // Under the person's own bar, a line between them; with no bar of theirs (their login has no reading), the card's first rows.
    <div className="space-y-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0" aria-label="Accounts' usage">
      {rows.map(({ key, label, Logo, account, now }) => (
        <div key={key} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
          <span className="flex w-28 min-w-0 items-center gap-2">
            <Logo className="size-3.5 shrink-0 text-muted-foreground" title={label} />
            <span className="truncate">{account.name}</span>
          </span>
          <AccountBar percent={longest(account)?.percent} />
          <span className="text-xs text-muted-foreground">{usageWords(account, now) ?? ''}</span>
        </div>
      ))}
    </div>
  )
}
