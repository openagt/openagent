import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Button, ButtonLink, Card, cn, PanelGroup, SavedMark, Skeleton, useSaved } from '@openagt/util-ui-elements'
import { ACCOUNTS_SETTINGS, MAX_SPEND_OFFSET, ModuleSlot, Slot, formatDuration, formatResetDay, formatResetTooltip, useModuleHost, useViewsAt, type UiActionResult, type UiCardProps } from '@openagt/ui/module'
import { QUOTA_WEEK_MS, boundaryFromResetsAt, type QuotaBoundary } from '../src/usage/quota-boundary.js'
import { weekDays, quotaTone, limitPercent, projectedRange, paceDeviationMs, type QuotaTone } from './quota-bar.js'
import { timeUntil } from './AgentAccounts.js'
import { longest, useAllAccounts, type AccountRow, type AccountsView } from './accounts.js'
import { ClaudeLogo, CodexLogo } from './logos.js'

// The Overview's usage card: every account the person's runs may take, as one pool, their own and
// the ones teammates share with them (#2710). One account at a time is drawn as its week (#960), the
// one runs take first until a row is picked: one track edge to edge, from when the account's quota
// week began to when it resets, its fill what has been spent, the `|` the boundary (how much of it
// may be gone by now), its colour the two compared. Under it, each account is a row, a thin bar with
// the same line on it; a press on one draws it.
//
// The stop line is a module's (usage-limit, a plugin): it may put on the bars the line unattended
// work stops at, as an offset from each account's boundary, the same on every account, so one
// handle moves it on all of them: the graph draws the room left before it, dimmed, and the handle;
// the module reads the offset and saves the one a drag picked. With no such module the card shows
// the accounts only.

/**
 * The bar's colour per tone. Fill and marker share a scale so the comparison reads at a glance.
 * Under pace, the usual case, is the primary colour, so the bar follows the one a person picked.
 */
const TONE_FILL: Record<QuotaTone, string> = {
  under: 'bg-primary',
  near: 'bg-info',
  over: 'bg-warning',
  full: 'bg-danger',
}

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

/** How full an account is, as its row and the graph say it: its week, else its longest window. */
function percentOf(account: AccountRow, week: Week | undefined): number | undefined {
  return week?.percent ?? longest(account)?.percent
}

/** How the week is going, in a word or two: "on pace" within the band the bar's colour calls near it, else how far over or under, "2d under pace". */
export function paceWords(week: Week): string {
  if (quotaTone(week.percent, week.boundary.percent) === 'near') return 'on pace'
  const deviation = paceDeviationMs(week.percent, week.boundary.percent, week.boundary.resetsAt - week.boundary.startsAt)
  return `${formatDuration(Math.abs(deviation))} ${deviation > 0 ? 'over' : 'under'} pace`
}

/** The line under the account's name: until when a limit or a refusal keeps it out, else when its week resets and how it is going. */
function standing(account: AccountRow, week: Week | undefined, now: number): { words: string; title?: string } {
  if (account.state === 'limited' && account.limitedUntil !== undefined) return account.refused !== undefined ? { words: `Refused, tried again in ${timeUntil(account.limitedUntil, now)}`, title: account.refused } : { words: `Limited, free again in ${timeUntil(account.limitedUntil, now)}` }
  if (week) return { words: `Resets ${formatResetDay(week.boundary.resetsAt)} · ${paceWords(week)}`, title: formatResetTooltip(week.boundary.resetsAt) }
  const window = longest(account)
  if (window?.resetsAt !== undefined) return { words: `Resets ${formatResetDay(window.resetsAt)}`, title: formatResetTooltip(window.resetsAt) }
  return { words: window === undefined ? 'Not read yet' : 'Reset not known yet' }
}

/** What a row says at its end: limited, refused, full, or how full. */
function rowWords(account: AccountRow, percent: number | undefined): string {
  if (account.state === 'limited') return account.refused !== undefined ? 'refused' : 'limited'
  if (percent === undefined) return ''
  return percent >= 100 ? 'full' : `${Math.round(percent)}%`
}

/**
 * The account drawn: its mark and name, whose it is where it is a teammate's, "in use" where it is
 * the one runs take first, how full it is in large, and under its name when it resets and how its
 * week is going.
 */
function AccountHead({ row, week, now }: { row: PoolRow; week: Week | undefined; now: number }) {
  const { account, label, Logo } = row
  const percent = percentOf(account, week)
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
      </div>
      {percent !== undefined && <span className="text-2xl font-semibold tabular-nums">{account.state === 'limited' || percent < 100 ? `${Math.round(percent)}%` : 'full'}</span>}
    </div>
  )
}

/**
 * The week as a track of days, each its own segment. With a stop line (`offset` given) the fill is
 * split in two (#960 Edit): what's already used, at full opacity, and the room left before
 * automations stop, dimmed. The handle sits on that room's right edge, its value said under it, and
 * dragging it is what moves the line. Without one, the track is what is used and the boundary.
 *
 * The boundary is drawn exactly where it gates the pace: continuous, not a value that jumps once a
 * day, so its place on the track always names the instant `now` falls on.
 */
function WeekGraph({ week, offset, onChangeOffset }: { week: Week; offset?: number; onChangeOffset?: (offset: number) => void }) {
  const { boundary, percent } = week
  // Calendar days (#960 Edit): each segment's width is how much of that day is in the week.
  const days = weekDays(boundary.startsAt, boundary.resetsAt)
  const today = days.findIndex(day => boundary.percent >= day.startPercent && boundary.percent < day.endPercent)
  const tone = quotaTone(percent, boundary.percent)
  const limited = offset !== undefined
  const limit = limitPercent(boundary.percent, offset ?? 0)
  // With no stop line there is no room to draw: the used fill alone.
  const room = projectedRange(percent, limited ? limit : percent)
  const label = `${Math.round(percent)}% of the week used, against a boundary of ${Math.round(boundary.percent)}% on day ${boundary.day} of 7`
  /** How much of a day's segment a point of the week fills, 0-100. */
  const within = (day: (typeof days)[number], at: number): number => Math.min(Math.max(((at - day.startPercent) / (day.endPercent - day.startPercent)) * 100, 0), 100)

  return (
    <div>
      {/* One label per day, centred in its own share of the track; today's stands out. */}
      <div className="relative h-4 text-xs text-muted-foreground">
        {days.map(
          (day, i) =>
            day.label && (
              <span key={i} className={cn('absolute top-0 -translate-x-1/2', i === today && 'font-semibold text-foreground')} style={{ left: `${(day.startPercent + day.endPercent) / 2}%` }}>
                {day.label}
              </span>
            ),
        )}
      </div>
      <div className="relative mt-2 h-4">
        <div role="img" aria-label={label} className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2">
          {days.map((day, i) => (
            <div key={i} className="absolute inset-y-0 px-0.5" style={{ left: `${day.startPercent}%`, width: `${day.endPercent - day.startPercent}%` }}>
              <div className="relative h-full overflow-hidden rounded-full bg-muted">
                {/* The room left before automations stop, dimmed, under what is used. */}
                {room.end > room.start && <div className={cn('absolute inset-y-0 left-0 opacity-35', TONE_FILL[tone])} style={{ width: `${within(day, room.end)}%` }} />}
                <div className={cn('absolute inset-y-0 left-0', TONE_FILL[tone])} style={{ width: `${within(day, room.start)}%` }} />
              </div>
            </div>
          ))}
          {/* The boundary, through the track. */}
          <div className="absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/60" style={{ left: `${Math.min(Math.max(boundary.percent, 0), 100)}%` }} aria-hidden />
        </div>
        {/* The line, as a real `<input type="range">` so it is draggable and keyboard-operable, valued
            on the track's own 0-100 scale so the thumb the browser draws sits on the dimmed room's
            edge: a native thumb is always at (value - min) / (max - min) of the box. The offset's
            ±MAX_SPEND_OFFSET reach is held in the change handler instead, on the offset it makes. */}
        {limited && (
          <input
            name="spend-offset"
            type="range"
            aria-label="Automations stop at"
            aria-valuetext={`${Math.round(limit)}%`}
            disabled={!onChangeOffset}
            className={cn(
              'absolute inset-0 h-full w-full appearance-none bg-transparent',
              onChangeOffset && 'cursor-grab active:cursor-grabbing',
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
            value={limit}
            onChange={e => {
              const rawOffset = Math.round(Number(e.target.value) - boundary.percent)
              onChangeOffset?.(Math.min(Math.max(rawOffset, -MAX_SPEND_OFFSET), MAX_SPEND_OFFSET))
            }}
          />
        )}
      </div>
      {/* Where the line is, under the handle. */}
      {limited && (
        <div className="relative mt-1 h-5" aria-hidden>
          <span className="absolute top-0 -translate-x-1/2 rounded-sm bg-foreground px-1 text-xs font-medium tabular-nums text-background" style={{ left: `${limit}%` }}>
            {Math.round(limit)}%
          </span>
        </div>
      )}
    </div>
  )
}

/** A row's bar: as thin as a line, filled as far as the account is gone, in the graph's colours, with the line where automations stop on it. */
function LineBar({ percent, tone, line }: { percent: number | undefined; tone: QuotaTone; line: number | undefined }) {
  const used = Math.min(100, Math.max(0, percent ?? 0))
  return (
    <span aria-hidden className="relative h-1.5 min-w-0 flex-1 rounded-full bg-foreground/10">
      <span className={cn('absolute inset-y-0 left-0 rounded-full', TONE_FILL[tone])} style={{ width: `${used}%` }} />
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
          const week = weekOf(account, now)
          const percent = percentOf(account, week)
          const tone = week ? quotaTone(week.percent, week.boundary.percent) : (percent ?? 0) >= 100 ? 'full' : 'under'
          const words = rowWords(account, percent)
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
              <LineBar percent={percent} tone={tone} line={week && offset !== undefined ? limitPercent(week.boundary.percent, offset) : undefined} />
              <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{words}</span>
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

/** The accounts as the card draws them: what it shows comes through the context, so the component a module's usage line is handed stays the same from render to render, and a drag on its handle is never cut short. */
const Pool = createContext<{ rows: PoolRow[]; now: number } | null>(null)

/**
 * The accounts: the one picked drawn as its week, with the line a module's usage line
 * (`usage.line`) puts on it, how far the line goes in a sentence (one with a month's limit alone
 * says it has no week instead), and each account a row with the line on its bar. The handle moves
 * the line on all of them; the module saves where it rests, and that it was saved, or why not, is
 * said under the graph.
 */
function PoolAccounts({ offset: saved, onChangeOffset }: { offset?: number; onChangeOffset?: (points: number) => Promise<UiActionResult> }) {
  const data = useContext(Pool)
  const [picked, setPicked] = useState<string | undefined>()
  const [offset, setOffset, error, justSaved] = useSpendOffset(saved, points => onChangeOffset?.(points) ?? Promise.resolve({ ok: true }))
  if (!data) return null
  const { rows, now } = data
  // The one runs take first, until a row is pressed.
  const shown = rows.find(row => row.key === picked) ?? rows.find(row => row.account.state === 'in-use') ?? rows[0]!
  const week = weekOf(shown.account, now)
  return (
    <div className="space-y-4">
      <AccountHead row={shown} week={week} now={now} />
      {week && <WeekGraph week={week} {...(offset !== undefined ? { offset } : {})} {...(onChangeOffset ? { onChangeOffset: setOffset } : {})} />}
      {/* A month's limit alone has no week to draw nor a line on it: said in their place. */}
      {!week && monthOnly(shown.account) && <p className="text-xs text-muted-foreground">No weekly limit: automations use this account until the month is full.</p>}
      {week && offset !== undefined && (
        <p className="text-xs text-muted-foreground">
          Automations stop at <strong className="font-semibold text-foreground">{Math.round(limitPercent(week.boundary.percent, offset))}%</strong> of this account.
          {onChangeOffset && ' Drag to change.'}
          {justSaved && <SavedMark className="ml-2 align-bottom" />}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          The line was not saved: {error}
        </p>
      )}
      {rows.length > 1 && <AccountRows rows={rows} shown={shown.key} now={now} offset={offset} onPick={setPicked} />}
    </div>
  )
}

/** Where the person's runs have no account to take: adding one. */
function NoAccounts({ href, onAdd }: { href: string; onAdd: () => void }) {
  return (
    <div className="flex flex-col items-center py-4 text-center">
      <p className="text-sm font-medium">No accounts of yours here</p>
      <p className="mt-1 text-xs text-muted-foreground">Add one to see how much of its limits is used.</p>
      <ButtonLink variant="secondary" className="mt-3" href={href} onGo={onAdd}>
        Add an account
      </ButtonLink>
    </div>
  )
}

/** The Overview's usage card (`overview.card`): the accounts the person's runs may take, how full each is, and the stop line a module puts on them. */
export function Usage({ projects }: UiCardProps) {
  const host = useModuleHost()
  const { views } = useAllAccounts(host)
  // The bars have one line: the first module's, given the projects shown that have it.
  const line = useViewsAt('usage.line', undefined)[0]
  const lineProjects = line ? projects.filter(project => line.computer || line.projects.includes(project.id)) : []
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
            return (
              <Pool.Provider value={{ rows, now }}>
                {line ? (
                  <ModuleSlot package={line.package} label="usage limit">
                    <line.View projects={lineProjects} Bar={PoolAccounts} />
                  </ModuleSlot>
                ) : (
                  <PoolAccounts />
                )}
              </Pool.Provider>
            )
          }}
        </Slot>
      </Card>
    </PanelGroup>
  )
}
