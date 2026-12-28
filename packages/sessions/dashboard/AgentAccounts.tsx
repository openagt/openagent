import { useState } from 'react'
import { Plus, RefreshCw, UserRound } from 'lucide-react'
import { QuotaDot, Segmented, SetupRow, cn, inPlace, quotaLeft, useBoxMenu } from '@openagt/ui/module'
import { accountUse, longest, runAccounts, takenAccount, type AccountRow, type AccountsView, type AccountWindow } from './accounts.js'

// The accounts of a coding agent, in the Account row of the menu under the message box and of a
// profile's editor: which one a session starts on, and how full each is. The usage card draws each one's week (`Usage`);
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

/** What a window is a limit of, in words; another is said by its own name ("5 h limit"). */
const LIMITS: Record<string, string> = { week: 'weekly limit', month: 'monthly limit' }

/** How much of an account is left, as its hover says it: "94% of its weekly limit left, resets in 4 days". None before anything said it. */
export function leftWords(account: AccountRow, now: number): string | undefined {
  const window = longest(account)
  if (window === undefined) return undefined
  const resets = window.resetsAt !== undefined && window.resetsAt > now ? `, resets in ${timeUntil(window.resetsAt, now)}` : ''
  return `${quotaLeft(window.percent)}% of its ${LIMITS[window.label] ?? `${window.label} limit`} left${resets}`
}

/** Why no session can be put on an account now, and until when: "Limited: resets in 2 h". None where one can. */
export function outWords(account: AccountRow, now: number): string | undefined {
  if (account.limitedUntil === undefined) return undefined
  return `${account.refused !== undefined ? 'Refused: tried again' : 'Limited: resets'} in ${timeUntil(account.limitedUntil, now)}`
}

/** The ring of what is left of an account, as the button under the message box draws it, or a person's icon before that is read. */
export function AccountRing({ account }: { account: AccountRow | undefined }) {
  const share = account && accountUse(account).share
  return share !== undefined ? <QuotaDot left={quotaLeft(share)} /> : <UserRound className="size-3.5 shrink-0" aria-hidden />
}

/**
 * The Account row: the coding agent's accounts in the row, one press each, as the
 * Coding agent, Model and Effort rows are (#2797: no dropdown inside the box's menu), each after the
 * ring of what is left of it, its number on its hover (Rom's pick D, #3229), the one the session
 * starts on lit (the first with room, as the launcher's line names it). One a limit keeps out, or its
 * agent refused, is greyed out and takes no press: it says until when. After them a press that asks the agent again, now, whether an account said limited still is
 * (a limit can go before its time: a bigger plan), turning while it asks, and, in the
 * launcher, one that adds an account in Settings › Accounts. In a started session, the account it
 * is on is lit, and another picked goes with its next message.
 */
export function AgentAccountsRow({
  view,
  value,
  busy,
  note,
  onPick,
  add,
  onRecheck,
}: {
  view: AccountsView
  /** The account lit, by its name: a started session's, whatever a limit says of it. Unsaid, the one a session starts on. */
  value?: string | undefined
  busy: boolean
  /** Said beside the row's label: "From your next message on", for a session's pick. */
  note?: string
  onPick: (account: string) => void
  /** Add account: a link where it goes. */
  add?: { href: string; onGo: () => void }
  onRecheck: () => Promise<void>
}) {
  const [checking, setChecking] = useState(false)
  const menu = useBoxMenu()
  const lit = value ?? takenAccount(view)?.id
  const recheck = (): void => {
    if (checking) return
    setChecking(true)
    void onRecheck()
      .catch(() => {})
      .finally(() => setChecking(false))
  }
  return (
    <SetupRow icon={<UserRound aria-hidden />} label="Account" {...(note !== undefined ? { note } : {})}>
      {/* The presses stay beside the accounts: where the row is narrow, the accounts wrap among themselves, as the Model row's do. */}
      <span className="flex min-w-0 items-center gap-1.5">
        <Segmented
          size="sm"
          label="Account"
          value={lit ?? null}
          disabled={busy}
          className="min-w-0"
          options={runAccounts(view).map(account => {
            const { left } = accountUse(account)
            const why = outWords(account, view.now)
            return {
              value: account.id,
              icon: <AccountRing account={account} />,
              // A long name is cut, never why the account is out.
              label: (
                <>
                  <span className="max-w-32 min-w-0 truncate">{account.name}</span>
                  {why === undefined && left !== undefined && <span className="sr-only">{`, ${left}`}</span>}
                </>
              ),
              description: why === undefined ? leftWords(account, view.now) : account.refused,
              disabled: why !== undefined,
              why,
            }
          })}
          onChange={onPick}
        />
        <button type="button" onClick={recheck} aria-label="Check the accounts again" title="Check the accounts again: whether a limit is still there" aria-busy={checking} className={PRESS_CLASS}>
          <RefreshCw className={cn('size-3.5', checking && 'animate-spin')} aria-hidden />
        </button>
        {add && (
          <a
            href={add.href}
            onClick={inPlace(() => {
              menu.close()
              add.onGo()
            })}
            aria-label="Add account"
            title="Add account, in Settings › Accounts"
            className={PRESS_CLASS}
          >
            <Plus className="size-3.5" aria-hidden />
          </a>
        )}
      </span>
    </SetupRow>
  )
}

/** An icon press beside the row's segments: as quiet as a segment not picked, the height of one. */
const PRESS_CLASS = 'focus-ring inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-md:h-9 max-md:min-w-9'
