import { useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import { MenuTick, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, cn } from '@openagt/ui/module'
import { accountUse, runAccounts, takenAccount, type AccountsView, type AccountWindow } from './accounts.js'

// The accounts runs use, per coding agent, in the agent's part of the agent menu under the message
// box: which one is first, and how full each is. The usage card draws each one's week (`Usage`);
// adding and removing them is the accounts card's.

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

/**
 * An agent's accounts in its part of the agent menu, under its models: the one its runs take
 * first checked, the first with room as the launcher's line names it, how full each is, and adding
 * one. A pick keeps the menu open, so the check is seen to move. The small press beside the heading asks the agent again, now, whether an account
 * said limited still is: a limit can go before its time (a bigger plan). It turns while it asks.
 */
export function AgentAccountItems({ view, onPick, onAdd, onRecheck }: { view: AccountsView; onPick: (account: string) => void; onAdd: () => void; onRecheck: () => Promise<void> }) {
  const [checking, setChecking] = useState(false)
  const taken = takenAccount(view)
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
        {runAccounts(view).map(account => (
          <DropdownMenuItem key={account.id} closeOnClick={false} onClick={() => onPick(account.id)}>
            <span className="flex-1 truncate">{account.name}</span>
            <span className="text-xs text-muted-foreground">{accountUse(account).percent ?? ''}</span>
            <MenuTick on={account.id === taken?.id} />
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
