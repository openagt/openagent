import { cn, formatResetDay, formatResetMoment, usageLeft, usageTone } from '@openagt/ui/module'
import type { CodingAgentAccount } from '@openagt/sessions/parts'
import { accountWindows, standingOn, type Standing } from '../src/accounts.js'
import { AUTOMATIONS, KEPT } from './colors.js'

// Each account against the limit, as a subtraction: what is left of it, less what is kept for the
// person, is what automations can use. Under it, in words, whether the limit is reached and what
// automations do. Reckoned here as Automations asks it before each session (`standingOn`), so it
// follows the slider as it is dragged.

const DAY_MS = 24 * 60 * 60_000
const QUARTER_MS = 15 * 60_000

/** A moment to come: by its day within the week, "Thu 2:30pm", else by its date, "Jan 19, 2:30pm". */
function moment(at: number, now: number): string {
  return at - now < 6 * DAY_MS ? formatResetDay(at) : formatResetMoment(at)
}

const upperFirst = (said: string): string => said.charAt(0).toUpperCase() + said.slice(1)

/** One account as its row shows it. */
interface Row {
  /** Whether the limit is reached, or why it does not come into it. */
  state: string
  /** What automations do about it. */
  then: string
  dot: string
  /** How much of it is left and how much of it is kept for the person, whole numbers 0-100, where known. */
  left?: number
  kept?: number
}

function rowOf(account: CodingAgentAccount, now: number, offset: number): Row & { open: boolean } {
  // What was read of one that is out says nothing.
  if (account.out !== undefined) return { open: false, state: upperFirst(account.out), then: 'Automations can’t use it now', dot: 'bg-warning' }
  // Its week, else its longest window: a month.
  const windows = accountWindows(account.windows, now)
  const shown = windows.find(window => window.kind === 'week') ?? windows.at(-1)
  const left = shown && usageLeft(shown.percentUsed)
  // What is known from its last session alone tells nothing of now, as Automations takes it.
  const standing = standingOn(account.notReadNow || account.windows.length === 0 ? undefined : account.windows, { now, offset })
  return { open: standing.state === 'open', ...(left !== undefined ? { left } : {}), ...said(standing, left ?? 0, now) }
}

function said(standing: Standing, left: number, now: number): Row {
  switch (standing.state) {
    case 'open': {
      const kept = Math.round(standing.kept ?? 0)
      // Never "0%" of an account they can use.
      return { state: standing.kept === undefined ? 'No weekly limit' : 'Limit not reached', then: `Automations can use ${Math.max(left - kept, 1)}%`, dot: 'bg-success', kept }
    }
    case 'waits':
      // To the next quarter of an hour: a reading in whole percents places it no closer, and it is never said too early.
      return { state: 'Limit reached', then: `Automations wait until ${moment(Math.ceil(standing.until / QUARTER_MS) * QUARTER_MS, now)}`, dot: 'bg-warning', kept: Math.round(standing.kept) }
    case 'used-up':
      return { state: 'Used up', then: standing.resetsAt === undefined ? 'Nobody can use it now' : `Nobody can use it until ${moment(standing.resetsAt, now)}`, dot: 'bg-danger' }
    case 'unread':
      return { state: 'Usage unknown', then: 'Automations wait until it can be read', dot: 'bg-foreground/25' }
  }
}

/** The row's columns where it is wide; narrow, its name and its numbers, then its bar, then its words, each on its line. */
const COLUMNS = '@[40rem]:grid-cols-[8rem_minmax(0,1fr)_2.5rem_5rem_15.5rem]'

export function AccountStandings({ accounts, now, offset }: { accounts: readonly CodingAgentAccount[]; now: number; offset: number }) {
  const rows = accounts.map(account => ({ account, row: rowOf(account, now, offset) }))
  const open = rows.filter(({ row }) => row.open).length
  return (
    <div className="@container">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 text-sm font-medium">
        <h3>Accounts now</h3>
        <p>
          Automations can use {open} of {accounts.length}
        </p>
      </div>
      <div aria-hidden className={cn('mt-3 hidden gap-x-4 border-b border-hairline pb-1.5 text-xs text-faint-foreground @[40rem]:grid', COLUMNS)}>
        <span>Account</span>
        <span className="col-start-3 text-right">Left</span>
        <span className="text-right whitespace-nowrap">Kept for you</span>
      </div>
      <ul aria-label="Accounts" className="mt-3 flex flex-col gap-5 @[40rem]:mt-0 @[40rem]:gap-0 @[40rem]:divide-y @[40rem]:divide-hairline">
        {rows.map(({ account, row }) => (
          <AccountStanding key={account.id} account={account} row={row} />
        ))}
      </ul>
    </div>
  )
}

function AccountStanding({ account: { name, sharedBy, agent, Logo }, row: { state, then, dot, left, kept } }: { account: CodingAgentAccount; row: Row }) {
  // The part of what is left that is kept; with no telling how much is, all of it counts as kept: automations use none.
  const ours = left === undefined ? 0 : Math.min(left, kept ?? left)
  return (
    <li className={cn('grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1.5 text-sm @[40rem]:gap-x-4 @[40rem]:py-2', COLUMNS)} {...(sharedBy !== undefined ? { title: `${sharedBy}, shared with the team` } : {})}>
      <span className="flex min-w-0 items-center gap-2">
        <Logo className="size-4 shrink-0 text-muted-foreground" title={agent} />
        <span className="truncate">{name}</span>
      </span>
      <span className={cn('text-right text-xs tabular-nums @[40rem]:order-1 @[40rem]:col-span-1', kept === undefined && 'col-span-2')}>
        {left !== undefined && (
          <>
            {left}%<span className="@[40rem]:sr-only"> left</span>
          </>
        )}
      </span>
      <span className={cn('text-right text-xs text-muted-foreground tabular-nums @[40rem]:order-1 @[40rem]:block', kept === undefined && 'hidden')}>
        {kept !== undefined && (
          <>
            {kept}%<span className="@[40rem]:sr-only"> kept for you</span>
          </>
        )}
      </span>
      <span aria-hidden className={cn('relative col-span-3 h-2 overflow-hidden rounded-full @[40rem]:col-span-1', left === 0 ? usageTone(0).barTrack : 'bg-foreground/10')}>
        {ours > 0 && <span data-kept className={cn('absolute inset-y-0 left-0', KEPT)} style={{ width: `${ours}%` }} />}
        {left !== undefined && left > ours && <span data-automations className={cn('absolute inset-y-0', AUTOMATIONS, ours > 0 && 'border-l-2 border-background')} style={{ left: `${ours}%`, width: `${left - ours}%` }} />}
      </span>
      <span className="col-span-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 text-xs @[40rem]:order-2 @[40rem]:col-span-1 @[40rem]:pl-2">
        <span aria-hidden className={cn('size-1.5 rounded-full', dot)} />
        <span className="font-medium">{state}</span>
        <span className="col-start-2 text-muted-foreground">{then}</span>
      </span>
    </li>
  )
}
