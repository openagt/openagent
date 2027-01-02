import { cn, formatResetDay, formatResetMoment, usageLeft, usageTone } from '@openagt/ui/module'
import type { CodingAgentAccount } from '@openagt/sessions/parts'
import { accountWindows, standingOn, type Standing } from '../src/accounts.js'

// Where each account stands with the line where it is: how much of it is left, the line on its bar,
// and whether automations can use it now or have reached the limit, and until when they wait. Reckoned
// here as Automations asks it before each session (`standingOn`), so it follows the slider as it is
// dragged.

const DAY_MS = 24 * 60 * 60_000
const QUARTER_MS = 15 * 60_000

/** A moment to come: by its day within the week, "Thu 2:30pm", else by its date, "Jan 19, 2:30pm". */
function moment(at: number, now: number): string {
  return at - now < 6 * DAY_MS ? formatResetDay(at) : formatResetMoment(at)
}

/** An account's words at the end of its row: what automations can do with it now. */
function words(standing: Standing, now: number): string {
  switch (standing.state) {
    case 'open':
      if (standing.stopsAt === undefined) return 'Can use it until the month is used up'
      return standing.stopsAt < 0.5 ? 'Can use all of it' : `Can use it until ${Math.round(standing.stopsAt)}% is left`
    case 'waits':
      // To the next quarter of an hour: a reading in whole percents places it no closer, and it is never said too early.
      return `Limit reached, wait until ${moment(Math.ceil(standing.until / QUARTER_MS) * QUARTER_MS, now)}`
    case 'used-up':
      return standing.resetsAt === undefined ? 'Used up' : `Used up, resets ${moment(standing.resetsAt, now)}`
    case 'unread':
      return 'Wait until its usage can be read'
  }
}

const upperFirst = (said: string): string => said.charAt(0).toUpperCase() + said.slice(1)

/** The row's columns where it is wide; narrow, its name and what is left, then its bar, then its words, each on its line. */
const COLUMNS = '@[40rem]:grid-cols-[9rem_minmax(0,1fr)_3.75rem_16rem]'

export function AccountStandings({ accounts, now, offset }: { accounts: readonly CodingAgentAccount[]; now: number; offset: number }) {
  return (
    <div className="@container">
      <div aria-hidden className={cn('hidden gap-x-3 border-b border-hairline pb-1.5 text-xs text-faint-foreground @[40rem]:grid', COLUMNS)}>
        <span>Account</span>
        <span className="col-span-2">Left this week</span>
        <span className="pl-3">Automations</span>
      </div>
      <ul aria-label="Accounts" className="flex flex-col gap-4 @[40rem]:gap-0 @[40rem]:pt-1">
        {accounts.map(account => (
          <AccountStanding key={account.id} account={account} now={now} offset={offset} />
        ))}
      </ul>
    </div>
  )
}

function AccountStanding({ account, now, offset }: { account: CodingAgentAccount; now: number; offset: number }) {
  const { name, sharedBy, agent, Logo, out } = account
  // What is known from its last session alone tells nothing of now, as Automations takes it.
  const standing = standingOn(account.notReadNow || account.windows.length === 0 ? undefined : account.windows, { now, offset })
  const warns = out !== undefined || standing.state === 'used-up'
  const open = out === undefined && standing.state === 'open'
  // Its week, else its longest window: a month. What was read of one that is out says nothing.
  const windows = accountWindows(account.windows, now)
  const shown = windows.find(window => window.kind === 'week') ?? windows.at(-1)
  const left = out === undefined && shown !== undefined ? usageLeft(shown.percentUsed) : undefined
  const tone = left !== undefined ? usageTone(left) : undefined
  const stopsAt = out === undefined && (standing.state === 'open' || standing.state === 'waits') ? standing.stopsAt : undefined
  return (
    <li className={cn('grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 text-sm @[40rem]:h-9', COLUMNS)} {...(sharedBy !== undefined ? { title: `${sharedBy}, shared with the team` } : {})}>
      <span className="flex min-w-0 items-center gap-2">
        <Logo className="size-4 shrink-0 text-muted-foreground" title={agent} />
        <span className="truncate">{name}</span>
      </span>
      <span className="text-right text-xs text-muted-foreground tabular-nums @[40rem]:order-1">{left !== undefined && `${left}% left`}</span>
      <span aria-hidden className={cn('relative col-span-2 h-1.5 rounded-full @[40rem]:col-span-1', tone?.barTrack ?? 'bg-foreground/10')}>
        {tone && <span className={cn('absolute inset-y-0 left-0 rounded-full', tone.bar)} style={{ width: `${left}%` }} />}
        {stopsAt !== undefined && <span data-line className="absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/60" style={{ left: `${stopsAt}%` }} />}
      </span>
      <span className={cn('col-span-2 flex items-center gap-2 text-xs @[40rem]:order-2 @[40rem]:col-span-1 @[40rem]:pl-3', warns ? 'text-warning' : open ? 'text-foreground' : 'text-muted-foreground')}>
        <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', warns ? 'bg-warning' : open ? 'bg-success' : 'bg-foreground/25')} />
        {out !== undefined ? upperFirst(out) : words(standing, now)}
      </span>
    </li>
  )
}
