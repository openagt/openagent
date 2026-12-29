import { useEffect, useRef, useState } from 'react'
import {
  Linked,
  ACCOUNTS_SETTINGS,
  Button,
  ButtonLink,
  Card,
  PanelGroup,
  Skeleton,
  SavedMark,
  Slot,
  cn,
  formatDuration,
  formatResetDay,
  formatResetTooltip,
  quotaLeft,
  quotaTone,
  useModuleHost,
  useOptionsAt,
  usePolled,
  useSaved,
  type UiActionResult,
} from '@openagt/ui/module'
import { QUOTA_WEEK_MS, boundaryFromResetsAt, type QuotaBoundary } from '@openagt/agent-driver/browser'
import { onPace, limitPercent, paceDeviationMs } from './quota-bar.js'
import { timeUntil } from './AgentAccounts.js'
import { longest, useAllAccounts, type AccountRow, type AccountsView } from './accounts.js'
import { ClaudeLogo, CodexLogo } from './logos.js'

// The Overview's usage card: every account the person's runs may take, as one pool, their own and
// the ones teammates share with them (#2710). One account at a time is drawn as its week (#960), the
// one runs take first until a row is picked: one bar that empties to the left as a battery does, its
// fill what is left of the week's quota (#3230), the `|` how much would be left at an even pace, its
// colour how much is left. Under it, each account is a row, a thin bar emptying the same way; a
// press on one draws it.
//
// A module may put a line on the bars (`usage.line`), as an offset from each account's boundary, the
// same on every account, so one handle moves it on all of them: automations stop once the fill is down
// to it; what the line means, where it is and how a move is kept are the
// module's. With no such module the card shows the accounts only.

/** The lists whose accounts the card shows, each account by its agent's mark, so a Claude account is told from a Codex one (#2535). */
const LISTS = [
  { list: 'claude', label: 'Claude', Logo: ClaudeLogo },
  { list: 'codex', label: 'Codex', Logo: CodexLogo },
] as const

/** An account, as the card shows it. */
interface PoolRow {
  /** Its list and its name: unique across the lists. */
  key: string
  /** Its agent, as its mark is titled. */
  label: string
  Logo: (typeof LISTS)[number]['Logo']
  account: AccountRow
}

/** An account's week, placed: how much of it is gone, and its boundary now. */
export interface Week {
  percent: number
  boundary: QuotaBoundary
}

/**
 * The accounts the person's runs may take, in the order the lists give them, the one runs try first
 * first: theirs and the ones shared with them; their own login left out where the agent has no such
 * login, as no run takes it.
 */
function poolRows(views: Record<string, AccountsView>): PoolRow[] {
  return LISTS.flatMap(({ list, label, Logo }) =>
    (views[list]?.accounts ?? []).filter(account => !(account.own && account.loggedOut)).map(account => ({ key: `${list}:${account.id}`, label, Logo, account })),
  )
}

/** An account's week as its reading says it, placed against `now`; one past its reset has begun again, empty. None where no reading says when it resets. */
export function weekOf(account: AccountRow, now: number): Week | undefined {
  const week = account.windows.find(window => window.label === 'week')
  if (week?.resetsAt === undefined) return undefined
  let resetsAt = week.resetsAt
  while (resetsAt <= now) resetsAt += QUOTA_WEEK_MS
  return { percent: resetsAt === week.resetsAt ? week.percent : 0, boundary: boundaryFromResetsAt(resetsAt, now) }
}

/** Whether an account's limit is a month's and no week's, as a Codex plan's may be: no week to draw, no line on one. */
function monthOnly(account: AccountRow): boolean {
  return account.windows.some(window => window.label === 'month') && !account.windows.some(window => window.label === 'week')
}

/** Whether no run can take the account until the person does something: signed out, or refused by its agent. What was last read of its limits says nothing then. */
function isOut(account: AccountRow): boolean {
  return account.loggedOut === true || account.refused !== undefined
}

/** How much of an account is left, as its row and the graph say it: of its week, else of its longest window; none said of one that is out. */
function leftOf(account: AccountRow, week: Week | undefined): number | undefined {
  if (isOut(account)) return undefined
  const percent = week?.percent ?? longest(account)?.percent
  return percent !== undefined ? quotaLeft(percent) : undefined
}

/** Where the line is on an account's bar: how much of its week is left as automations stop. */
function lineLeft(week: Week, offset: number): number {
  return 100 - limitPercent(week.boundary.percent, offset)
}

/** How the week is going, in a word or two: "on pace" near it, else how far over or under, "2d under pace". */
export function paceWords(week: Week): string {
  if (onPace(week.percent, week.boundary.percent)) return 'on pace'
  const deviation = paceDeviationMs(week.percent, week.boundary.percent, week.boundary.resetsAt - week.boundary.startsAt)
  return `${formatDuration(Math.abs(deviation))} ${deviation > 0 ? 'over' : 'under'} pace`
}

/** The line under the account's name: signed out, until when a limit or a refusal keeps it out, else when its week resets and how it is going. */
function standing(account: AccountRow, week: Week | undefined, now: number): { words: string; title?: string } {
  if (account.loggedOut) return { words: 'Signed out: runs skip it until it is signed in to again, in Settings › Accounts' }
  if (account.limitedUntil !== undefined) return { words: account.refused !== undefined ? `Refused, tried again in ${timeUntil(account.limitedUntil, now)}` : `Limited, free again in ${timeUntil(account.limitedUntil, now)}` }
  if (week) return { words: `Resets ${formatResetDay(week.boundary.resetsAt)} · ${paceWords(week)}`, title: formatResetTooltip(week.boundary.resetsAt) }
  const window = longest(account)
  if (window?.resetsAt !== undefined) return { words: `Resets ${formatResetDay(window.resetsAt)}`, title: formatResetTooltip(window.resetsAt) }
  return { words: window === undefined ? 'Not read yet' : 'Reset not known yet' }
}

/** What a row says at its end: signed out, limited, refused, or how much is left. */
function rowWords(account: AccountRow, left: number | undefined): string {
  if (account.loggedOut) return 'signed out'
  if (account.limitedUntil !== undefined) return account.refused !== undefined ? 'refused' : 'limited'
  return left !== undefined ? `${left}% left` : ''
}

/**
 * The account drawn: its mark and name, whose it is where it is a teammate's, "in use" where it is
 * the one runs take first, how much of it is left in large, and under its name when it resets and how its
 * week is going.
 */
function AccountHead({ row, week, now }: { row: PoolRow; week: Week | undefined; now: number }) {
  const { account, label, Logo } = row
  const left = leftOf(account, week)
  const { words, title } = standing(account, week, now)
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          <Logo className="size-4 shrink-0 text-muted-foreground" title={label} />
          <span className="truncate text-sm font-medium">{account.name}</span>
          {account.sharedBy !== undefined && <span className="shrink-0 text-xs text-muted-foreground">{account.sharedBy}</span>}
          {account.state === 'in-use' && <span className="shrink-0 text-xs text-success">in use</span>}
        </div>
        <p className="pl-6 text-xs text-muted-foreground" {...(title !== undefined ? { title } : {})}>
          {words}
        </p>
        {account.refused !== undefined && <p className="pl-6 text-xs break-words text-warning"><Linked text={account.refused} /></p>}
      </div>
      {left !== undefined && (
        <span className="shrink-0 text-2xl font-semibold tabular-nums">
          {left}%<span className="ml-1 text-xs font-normal text-muted-foreground">left</span>
        </span>
      )}
    </div>
  )
}

/** The line a module puts on the bars, as the card draws it: what it marks, how far either side of an account's boundary its handle goes, where it is, and how it is moved. */
interface Line {
  label: string
  reach: number
  offset: number
  onChange: (offset: number) => void
}

/**
 * The week's quota as a battery: the fill is what is left, emptying to the left, reddish once nearly
 * nothing is, and the `|` how much would be left had the week been spent evenly until now, so a fill
 * past it is quota to spare. With a line, its handle, its value said under it, and dragging it is
 * what moves the line: automations stop once the fill is down to it. The even pace is said under
 * the bar, or above it where the handle's value is.
 */
function WeekGraph({ week, line }: { week: Week; line: Line | undefined }) {
  const { boundary, percent } = week
  const left = quotaLeft(percent)
  const even = 100 - Math.min(Math.max(boundary.percent, 0), 100)
  const tone = quotaTone(left)
  const stop = line && lineLeft(week, line.offset)
  const pace = (
    <div className="relative h-4 text-xs text-muted-foreground" aria-hidden>
      {/* Held within the bar's ends, half its own width from each. */}
      <span className="absolute top-0 -translate-x-1/2 whitespace-nowrap" style={{ left: `clamp(2.75rem, ${even}%, calc(100% - 2.75rem))` }}>
        even pace: {Math.round(even)}%
      </span>
    </div>
  )

  return (
    <div className="space-y-1">
      {line && pace}
      <div className="relative h-4">
        <div role="img" aria-label={`${left}% of the week left, ${Math.round(even)}% at an even pace`} className={cn('absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full', tone.barTrack)}>
          <div className={cn('absolute inset-y-0 left-0 rounded-full', tone.bar)} style={{ width: `${left}%` }} />
          <div data-even-pace className="absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/60" style={{ left: `${even}%` }} />
        </div>
        {/* The line, as a real `<input type="range">` so it is draggable and keyboard-operable, valued
            on the track's own 0-100 scale so the thumb the browser draws sits where the
            line is: a native thumb is always at (value - min) / (max - min) of the box. The offset's
            reach is held in the change handler instead, on the offset it makes. */}
        {line && stop !== undefined && (
          <input
            name="spend-offset"
            type="range"
            aria-label={line.label}
            aria-valuetext={`${Math.round(stop)}% left`}
            className={cn(
              'absolute inset-0 h-full w-full cursor-grab appearance-none bg-transparent active:cursor-grabbing',
              '[&::-webkit-slider-runnable-track]:bg-transparent',
              '[&::-moz-range-track]:border-none [&::-moz-range-track]:bg-transparent',
              '[&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full',
              '[&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-background [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:shadow-sm',
              '[&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full',
              '[&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-background [&::-moz-range-thumb]:bg-foreground [&::-moz-range-thumb]:shadow-sm',
            )}
            min={0}
            max={100}
            step="any"
            value={stop}
            onChange={e => {
              const rawOffset = Math.round(100 - Number(e.target.value) - boundary.percent)
              line.onChange(Math.min(Math.max(rawOffset, -line.reach), line.reach))
            }}
          />
        )}
      </div>
      {!line && pace}
      {/* Where the line is, under the handle. */}
      {stop !== undefined && (
        <div className="relative h-5" aria-hidden>
          <span className="absolute top-0 -translate-x-1/2 rounded-sm bg-foreground px-1 text-xs font-medium tabular-nums text-background" style={{ left: `${stop}%` }}>
            {Math.round(stop)}%
          </span>
        </div>
      )}
    </div>
  )
}

/** A row's bar: as thin as a line, filled as far as the account has quota left, in the graph's colours, with the module's line on it. */
function LineBar({ left, line }: { left: number | undefined; line: number | undefined }) {
  const tone = left !== undefined ? quotaTone(left) : undefined
  return (
    <span aria-hidden className={cn('relative h-1.5 min-w-0 flex-1 rounded-full', tone?.barTrack ?? 'bg-foreground/10')}>
      {tone && <span className={cn('absolute inset-y-0 left-0 rounded-full', tone.bar)} style={{ width: `${left}%` }} />}
      {line !== undefined && <span data-line className="absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/60" style={{ left: `${line}%` }} />}
    </span>
  )
}

/** Each account as a row, a teammate's saying whose it is on hover: a press draws it in the graph. */
function AccountRows({ rows, shown, now, offset, onPick }: { rows: PoolRow[]; shown: string; now: number; offset: number | undefined; onPick: (key: string) => void }) {
  return (
    <div className="border-t border-border pt-3">
      <div className="-mx-2 space-y-1" aria-label="Accounts">
        {rows.map(({ key, label, Logo, account }) => {
          const week = isOut(account) ? undefined : weekOf(account, now)
          const left = leftOf(account, week)
          const words = rowWords(account, left)
          return (
            <button
              key={key}
              type="button"
              aria-label={`${account.name} (${label})${words ? `: ${words}` : ''}`}
              aria-pressed={key === shown}
              {...(account.sharedBy !== undefined ? { title: `${account.sharedBy}, shared with the team` } : {})}
              onClick={() => onPick(key)}
              className={cn('flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/50', key === shown && 'bg-muted hover:bg-muted')}
            >
              <span className="flex w-32 min-w-0 shrink-0 items-center gap-2">
                <Logo className="size-4 shrink-0 text-muted-foreground" title={label} />
                <span className="truncate">{account.name}</span>
              </span>
              <LineBar left={left} line={week && offset !== undefined ? lineLeft(week, offset) : undefined} />
              <span className={cn('w-16 shrink-0 text-right text-xs tabular-nums', isOut(account) ? 'text-warning' : 'text-muted-foreground')}>{words}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** How long the handle rests before its value is saved: a drag is many changes, each a save by the module. */
const OFFSET_WRITE_DELAY_MS = 500

/**
 * The handle's position, held here rather than read straight off the module's read, and saved by
 * the module once it rests (#960). `undefined` until the module's first answer: no handle yet.
 *
 * The saved value only comes back on the module's next read, so a handle bound directly to it
 * snapped back after every keypress and each keypress recomputed from the same stale number:
 * twenty presses of the arrow key moved the limit by one. This keeps the person's value until the
 * module's read catches up with it, which is the point at which the two agree anyway. A save that
 * fails says why, and the handle follows the module's value again; one that is stored says so (`justSaved`).
 */
export function useSpendOffset(serverOffset: number | undefined, save: (offset: number) => Promise<UiActionResult>): [offset: number | undefined, setOffset: (offset: number) => void, error: string | undefined, justSaved: boolean] {
  const [local, setLocal] = useState(serverOffset)
  const [error, setError] = useState<string | undefined>()
  const { saved, confirm, reset } = useSaved()
  // What we last wrote, while the read is still behind it. `null` means "follow the module".
  const pending = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    if (serverOffset === undefined) return
    if (pending.current !== null && pending.current !== serverOffset) return
    pending.current = null
    setLocal(serverOffset)
  }, [serverOffset])
  useEffect(() => () => clearTimeout(timer.current), [])

  return [
    local,
    (offset: number) => {
      setLocal(offset)
      setError(undefined)
      reset()
      pending.current = offset
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        void confirm(save(offset)).then(result => {
          if (result.ok || pending.current !== offset) return
          pending.current = null
          setError(result.error)
          if (serverOffset !== undefined) setLocal(serverOffset)
        })
      }, OFFSET_WRITE_DELAY_MS)
    },
    error,
    saved,
  ]
}

/**
 * The accounts: the one picked drawn as its week, with the line a module puts on it (`usage.line`),
 * how far the line goes in a sentence (one with a month's limit alone says it has no week instead),
 * and each account a row with the line on its bar. The handle moves the line on all of them; the
 * module saves where it rests, and that it was saved, or why not, is said under the graph.
 */
function PoolAccounts({ rows, now, module, saved }: { rows: PoolRow[]; now: number; module: UsageLine | undefined; /** Where the module's line is, once read. */ saved: number | undefined }) {
  const [picked, setPicked] = useState<string | undefined>()
  const [offset, setOffset, error, justSaved] = useSpendOffset(saved, points => module?.option.move(module.host, points) ?? Promise.resolve({ ok: true }))
  const line: Line | undefined = module && offset !== undefined ? { label: module.option.label, reach: module.option.reach, offset, onChange: setOffset } : undefined
  // The one runs take first, until a row is pressed.
  const shown = rows.find(row => row.key === picked) ?? rows.find(row => row.account.state === 'in-use') ?? rows[0]!
  const week = isOut(shown.account) ? undefined : weekOf(shown.account, now)
  return (
    <div className="space-y-4">
      <AccountHead row={shown} week={week} now={now} />
      {week && <WeekGraph week={week} line={line} />}
      {/* A month's limit alone has no week to draw nor a line on it: said in their place. */}
      {!week && !isOut(shown.account) && monthOnly(shown.account) && <p className="text-xs text-muted-foreground">No weekly limit: automations use this account until the month is used up.</p>}
      {week && line && (
        <p className="text-xs text-muted-foreground">
          {line.label} <strong className="font-semibold text-foreground">{Math.round(lineLeft(week, line.offset))}%</strong> left on this account. Drag to change.
          {justSaved && <SavedMark className="ml-2 align-bottom" />}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          The line was not saved: {error}
        </p>
      )}
      {rows.length > 1 && <AccountRows rows={rows} shown={shown.key} now={now} offset={line?.offset} onPick={setPicked} />}
    </div>
  )
}

/** Where the person's runs have no account to take: adding one. */
function NoAccounts({ href, onAdd }: { href: string; onAdd: () => void }) {
  return (
    <div className="flex flex-col items-center py-4 text-center">
      <p className="text-sm font-medium">No accounts of yours here</p>
      <p className="mt-1 text-xs text-muted-foreground">Add one to see how much of its limits is left.</p>
      <ButtonLink variant="secondary" className="mt-3" href={href} onGo={onAdd}>
        Add an account
      </ButtonLink>
    </div>
  )
}

/** The module whose line the bars have (`usage.line`). */
type UsageLine = ReturnType<typeof useOptionsAt<'usage.line'>>[number]

/** The Overview's usage card (`overview.card`): the accounts the person's runs may take, how much of each is left, and the line a module puts on them. */
export function Usage() {
  const host = useModuleHost()
  const { views } = useAllAccounts(host)
  // The bars have one line: the first module's.
  const line = useOptionsAt('usage.line', undefined)[0]
  const { value: saved } = usePolled<number | undefined>(line ? () => line.option.read(line.host) : null, undefined, 10_000, [line?.option.package], { remember: `usage-line:${line?.option.package}`, stored: true })
  return (
    <PanelGroup bare title="Usage">
      <Card className="p-4">
        <Slot
          of={{ state: views ? 'fresh' : 'unknown', value: views }}
          shape={
            <div className="space-y-4">
              <div className="flex h-8 items-center justify-between">
                <Skeleton className="h-3 w-1/3" />
                <Skeleton className="h-6 w-12" />
              </div>
              <div className="flex h-4 items-center">
                <Skeleton className="h-1.5 w-full rounded-full" />
              </div>
              <div className="flex h-4 items-center">
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          }
        >
          {views => {
            if (!views) return null
            const rows = poolRows(views)
            if (rows.length === 0) return <NoAccounts href={host.settingsHref(ACCOUNTS_SETTINGS)} onAdd={() => host.openSettings(ACCOUNTS_SETTINGS)} />
            // Each list's rows are counted from its own read; the lists are read together.
            const now = Math.max(...Object.values(views).map(view => view.now))
            return <PoolAccounts rows={rows} now={now} module={line} saved={saved} />
          }}
        </Slot>
      </Card>
    </PanelGroup>
  )
}
