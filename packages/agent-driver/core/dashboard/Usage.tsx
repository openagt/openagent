import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleHelp, TriangleAlert } from 'lucide-react'
import type { DriverQuotaWindow } from '@openagt/hooks'
import type { QuotaBoundary } from '../src/usage/quota-boundary.js'
import {
  Card,
  MAX_SPEND_OFFSET,
  ModuleSlot,
  PanelGroup,
  Skeleton,
  Slot,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  WordsShape,
  cn,
  formatDuration,
  formatDurationLong,
  formatRelative,
  formatResetDay,
  formatResetTooltip,
  useModuleHost,
  useViewsAt,
  type UiActionResult,
  type UiCardProps,
} from '@openagt/ui/module'
import type { QuotaView } from '../src/server.js'
import { notInstalled, loggedOut } from '../src/attention-items.js'
import { weekDays, quotaTone, limitPercent, projectedRange, paceDeviationMs, consumedQuotaMs, paceSharePercent, ONE_DAY_PERCENT, type QuotaTone } from './quota-bar.js'
import { AddedAccountsUsage } from './AgentAccounts.js'
import { useAccounts } from './accounts.js'
import { useAgentStates, useQuota } from './reads.js'

// The usage bar (#960): one week-long track, so "am I ahead or behind?" is a glance rather than a
// calculation. It replaces the pair of flat meters that came before (#519/#879), which showed the
// same two numbers with no shared axis — the account's week and the boundary were drawn as separate
// bars, so nothing on screen said the second was a line through the first.
//
// The week runs edge to edge: the left edge is when the account's quota week began, the right edge
// is when it resets. The fill is what has been spent, the `|` is the boundary — how much of it may
// be gone by now — and the colour is the two compared.
//
// The stop line is a module's: a package that starts unattended work may put on the bar the line
// that work stops at, as an offset from the boundary. The bar then draws the room left before it,
// dimmed, and a handle that moves it; the module reads the offset and saves the one a drag picked.
// With no such module the bar shows the account only.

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

/** Same scale, as text — the pace-deviation duration is coloured to match the bar it is about. */
const TONE_TEXT: Record<QuotaTone, string> = {
  under: 'text-primary',
  near: 'text-info',
  over: 'text-warning',
  full: 'text-danger',
}

const SEP = ' — '

/** The account's own week: the window the bar is about. */
function weekWindow(windows: DriverQuotaWindow[]): DriverQuotaWindow | undefined {
  return windows.find(w => w.kind === 'week')
}

/**
 * Why the week could not be placed, said precisely enough to act on.
 *
 * There are three ways to get here and they need three different sentences — the panel's own rule
 * is that the error *is* the bug report, and a reader cannot report what the message will not name.
 * It used to have two, so the third case borrowed the wrong one: a week line carrying no reset
 * time fell through to "the readout has no week", which is false, and the readout below the alert
 * plainly showed the week it had just denied having.
 *
 * A reset-less week line is a normal shape, not a malformed one — `parseQuotaReadout` returns it
 * whenever Claude Code prints a window without its `· resets …` tail — and it is the shape an
 * untouched account is most likely to print, since there is nothing yet to count down from. So it
 * does not claim a parse failure either; it says what is missing and why that leaves nothing to draw.
 *
 * Deliberately no widening of the parser to make any of these cases go away. Which shape a given
 * account actually prints is not knowable from here, and the message naming what it saw is how
 * that gets reported back — a speculative extra label mapping would just swallow the evidence.
 */
function unplaceableWeek(week: DriverQuotaWindow | undefined, windows: DriverQuotaWindow[]): string {
  const listed = windows.map(w => `“${w.label}”`).join(', ')
  if (!week) return `Couldn't parse quota: no “Current week (all models)” line in the readout — it reported ${listed}.`
  if (!week.resetsAtText) {
    // Not "couldn't parse": this readout parsed exactly as printed. The week simply arrived
    // without a reset, and the bar is a pace comparison — it needs both ends of the span.
    return (
      `No quota week to place: “${week.label}” reports ${week.percentUsed}% used but no reset time, ` +
      `and the week is drawn between its start and its reset — there is no span to place it in.`
    )
  }
  return `Couldn't parse quota: the week resets “${week.resetsAtText}”, which isn't a phrasing this version recognizes.`
}

/** A swatch-and-word pair for the legend below the bar. */
function LegendItem({ swatch, children }: { swatch: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1">
      {swatch}
      {children}
    </span>
  )
}

/**
 * The week as one track. With a stop line (`offset` given) it is split in two (#960 Edit): what's
 * already used, at full opacity, and the room left before unattended work stops, dimmed — one bar
 * read left-to-right rather than a used amount plus a handle floating apart from it. Dragging the
 * dim segment's own right edge is what moves that stop, so the control is the bar's shape rather
 * than a slider laid over it. Without one, the bar is what is used and the boundary.
 *
 * The boundary is drawn exactly where it gates the pace — continuous (#960 Edit), not a value that
 * jumps once a day, so its position on the bar always names
 * the actual instant `now` falls on. The limit is continuous too — it is a handle, not a reading.
 */
function WeekBar({
  boundary,
  percentUsed,
  offset,
  onChangeOffset,
  others,
}: {
  boundary: QuotaBoundary
  percentUsed: number
  /** The stop line's offset from the boundary, when a module puts one on the bar. */
  offset?: number
  onChangeOffset?: (offset: number) => void
  others: DriverQuotaWindow[]
}) {
  // Calendar days (#960 Edit): each segment's width is how much of that day is actually in the
  // week, so the axis places a label where most of that day falls rather than at a fixed seventh
  // regardless of the clock. A mid-day start still leaves one day split into two same-named
  // slivers straddling the reset — see {@link weekDays} — and only the larger keeps its label.
  const days = weekDays(boundary.startsAt, boundary.resetsAt)
  const tone = quotaTone(percentUsed, boundary.percent)
  const limited = offset !== undefined
  const limit = limitPercent(boundary.percent, offset ?? 0)
  // With no stop line there is no room to draw: the used fill alone.
  const projected = projectedRange(percentUsed, limited ? limit : percentUsed)
  const enabled = limited && projected.end > projected.start
  // How far ahead of the boundary's own pace the knob itself sits, as a duration — the same
  // arithmetic as the main figure's deviation, but of the limit rather than actual consumption.
  const limitDeviationMs = paceDeviationMs(limit, boundary.percent, boundary.resetsAt - boundary.startsAt)
  // A full day above the boundary, not merely past it — the knob already rests half a day ahead
  // by default, so a few points past the boundary is the normal state and only worth flagging
  // once it clears a whole day's worth of pace.
  const eagerConsumption = limited && limit > boundary.percent + ONE_DAY_PERCENT
  const label = `${Math.round(percentUsed)}% of the week used, against a boundary of ${Math.round(boundary.percent)}% on day ${boundary.day} of 7`
  // How far ahead of or behind the boundary's own pace consumption is, as a duration (#960 Edit):
  // "53% used" said almost nothing about whether today's pace was being kept; "2h" does.
  const weekMs = boundary.resetsAt - boundary.startsAt
  const deviationMs = paceDeviationMs(percentUsed, boundary.percent, weekMs)
  const over = deviationMs >= 0
  // The two readings #1367 asked for, beside the deviation rather than instead of it: what has
  // been spent as quota *time*, and what it is as a share of the allowance elapsed so far. The
  // dollar figure alone says nothing about whether today's rate is sustainable, and a share of the
  // week answers "how much is left" rather than "am I burning it too fast".
  const consumedMs = consumedQuotaMs(percentUsed, weekMs)
  const paceShare = paceSharePercent(percentUsed, boundary.percent)

  return (
    <div className="space-y-1.5">
      {/* One label per day, centred in its own share of the bar. */}
      <div className="relative h-4 text-xs text-muted-foreground">
        {days.map(
          (day, i) =>
            day.label && (
              <span key={i} className="absolute top-0 -translate-x-1/2" style={{ left: `${(day.startPercent + day.endPercent) / 2}%` }}>
                {day.label}
              </span>
            ),
        )}
      </div>
      <div className="relative h-4">
        <div role="img" aria-label={label} className="absolute inset-x-0 top-[3px] h-2.5 overflow-hidden rounded-full bg-muted">
          {/* Used, at full opacity. No corner between it and the segment after it — one bar, not
              two pills glued together. */}
          <div className={cn('absolute inset-y-0 left-0', TONE_FILL[tone])} style={{ width: `${projected.start}%` }} />
          {/* The room left before unattended work stops — the same colour, dimmed, right after the
              used fill, so the two read as one bar split in two rather than a mark over it. */}
          {enabled && (
            <div
              className={cn('absolute inset-y-0 opacity-35', TONE_FILL[tone])}
              style={{ left: `${projected.start}%`, width: `${projected.end - projected.start}%` }}
            />
          )}
          {/* The day delimiters — a notch through the fill at each day's own start, white so it
              reads against every tone the fill can be. */}
          {days.slice(1).map((day, i) => (
            <div key={i} className="absolute inset-y-0 w-1 bg-background/60" style={{ left: `${day.startPercent}%` }} aria-hidden />
          ))}
          {/* The boundary. Inside the same box as the fill, which is the whole point of one track. */}
          <div
            className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground"
            style={{ left: `${Math.min(Math.max(boundary.percent, 0), 100)}%` }}
            aria-hidden
          />
        </div>
        {/* The limit, as a real `<input type="range">` so it is draggable and keyboard-operable —
            but valued on the bar's own 0-100 scale rather than the offset's, so the thumb the
            browser draws lines up with the dimmed segment's own edge instead of a second,
            differently-scaled track. A native thumb's position is always (value - min) / (max -
            min) of the box, so min/max have to stay 0/100 exactly — anything narrower (say,
            clamped to the offset's own reach) would stretch that fraction and the thumb would
            drift from that edge instead of sitting on it. The ±MAX_SPEND_OFFSET reach is enforced
            in the change handler instead, on the offset it produces. Dragging it is what changes
            where the dimmed segment ends. */}
        {limited && <input
          name="spend-offset"
          type="range"
          aria-label="Unattended work stops at"
          className={cn(
            'absolute inset-0 h-full w-full cursor-grab appearance-none bg-transparent active:cursor-grabbing',
            '[&::-webkit-slider-runnable-track]:bg-transparent',
            '[&::-moz-range-track]:border-none [&::-moz-range-track]:bg-transparent',
            // A classic round knob, not the bracket-shaped mark this replaces — the split fill
            // beneath already shows the range it sets, so the thumb only needs to read as a handle.
            '[&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full',
            '[&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-background [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:shadow-sm',
            '[&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-none',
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
        />}
      </div>
      {/* One sentence a person reads, each figure still explained on hover: how far from the week's
          pace, how much is spent, what share of the pace that is, and when the week resets. */}
      <p className="text-sm text-muted-foreground">
        <Tooltip>
          <TooltipTrigger render={<span className="cursor-default" />}>
            You are <span className={cn('font-medium', TONE_TEXT[tone])}>{formatDuration(Math.abs(deviationMs))}</span> {over ? 'over' : 'under'} the week&apos;s pace
          </TooltipTrigger>
          <TooltipContent className="max-w-64">
            You are {formatDurationLong(Math.abs(deviationMs))} {over ? 'above' : 'below'} the quota boundary.<br/><br/>You&apos;re{' '}
            {over ? 'over-consuming' : 'under-consuming'}: you spend {over ? 'faster' : 'slower'} than the week&apos;s pace allows.
          </TooltipContent>
        </Tooltip>
        :{' '}
        <Tooltip>
          <TooltipTrigger render={<span className="cursor-default" />}>
            <span className="font-medium text-foreground">{formatDuration(consumedMs)}</span> spent
          </TooltipTrigger>
          <TooltipContent className="max-w-64">
            {formatDurationLong(consumedMs)} of the week&apos;s allowance has been consumed — {Math.round(percentUsed)}% of it, said
            in the same unit as the pace figure beside it.
          </TooltipContent>
        </Tooltip>
        {/* Absent for the first moments of the week, where the allowance so far is zero and every
            amount is infinitely above it. */}
        {paceShare !== undefined && (
          <>
            ,{' '}
            <Tooltip>
              <TooltipTrigger render={<span className="cursor-default" />}>
                <span className={cn('font-medium', TONE_TEXT[tone])}>{Math.round(paceShare)}%</span> of pace
              </TooltipTrigger>
              <TooltipContent className="max-w-64">
                Against the {Math.round(boundary.percent)}% of the week allowed by day {boundary.day} of 7 — 100% is exactly on
                pace. This is the line that parks unattended work, not the week&apos;s total.
              </TooltipContent>
            </Tooltip>
          </>
        )}
        .{' '}
        <Tooltip>
          <TooltipTrigger render={<span className="cursor-default" />}>Resets {formatResetDay(boundary.resetsAt)}</TooltipTrigger>
          <TooltipContent>{formatResetTooltip(boundary.resetsAt)}</TooltipContent>
        </Tooltip>
        .
        {/* Only where there's something beyond the week this bar already is — a lone account week
            has nothing left for the tooltip to add. */}
        {others.length > 1 ? (
          <>
            {' '}
            <Tooltip>
              <TooltipTrigger render={<span className="cursor-default" />}>Show all limits</TooltipTrigger>
              <TooltipContent>
                {/* A table, not stacked flex rows — each column has to line up across every window,
                    which only a real table (rather than each row sizing its own two flex items)
                    guarantees. */}
                <table className="border-collapse text-left">
                  <tbody>
                    {others.map(w => (
                      <OtherWindowRow key={w.label} window={w} />
                    ))}
                  </tbody>
                </table>
              </TooltipContent>
            </Tooltip>
          </>
        ) : null}
      </p>
      {/* The legend, and — on the same row (#960 Edit) — whether the knob has left any room to
          project. Grouped on the right since both describe the same knob: the warning first, since
          it explains why the state beside it might be worth a second look. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <LegendItem swatch={<span className={cn('h-2 w-2 rounded-sm', TONE_FILL[tone])} aria-hidden />}>Used</LegendItem>
          {limited && <LegendItem swatch={<span className={cn('h-2 w-2 rounded-sm opacity-35', TONE_FILL[tone])} aria-hidden />}>Budget for Autonomous AI</LegendItem>}
          <LegendItem swatch={<span className="h-2 w-0.5 bg-foreground" aria-hidden />}>
            <Tooltip>
              <TooltipTrigger render={<span className="inline-flex cursor-default items-center gap-0.5" />}>
                Quota boundary
                <CircleHelp className="h-3 w-3" aria-hidden />
              </TooltipTrigger>
              <TooltipContent className="max-w-64 space-y-2">
                <p>
                  Not a hard limit — just an indication of whether you're over- or under-consuming. It's calculated as a pro-rated share
                  of the weekly limit.
                </p>
                <p>If your usage matches the quota boundary, then you're spending exactly what the week's pace allows.</p>
                <p>Fun fact: the quota boundary is shown exactly at the current time in the week usage bar above.</p>
              </TooltipContent>
            </Tooltip>
          </LegendItem>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {eagerConsumption && (
            <Tooltip>
              <TooltipTrigger render={<span className="inline-flex cursor-default items-center gap-1 text-warning" />}>
                <TriangleAlert className="h-3 w-3" aria-hidden />
                Eager consumption
                <CircleHelp className="h-3 w-3" aria-hidden />
              </TooltipTrigger>
              <TooltipContent>Autonomous AI will spend tokens {formatDurationLong(limitDeviationMs)} faster than the week's pace allows</TooltipContent>
            </Tooltip>
          )}
          {limited && <Tooltip>
            {/* What the handle allows, said as a sentence, with how far it goes; how to change it after, in grey. */}
            <TooltipTrigger render={<span className={cn('inline-flex cursor-default items-center gap-1.5 text-xs', enabled ? 'text-foreground' : 'text-warning')} />}>
              <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', enabled ? 'bg-primary' : 'bg-warning')} />
              {enabled ? (
                <>
                  Agents may start work on their own up to <strong className="tabular-nums">{Math.round(limit)}%</strong> of the week
                  <span className="text-muted-foreground">· drag the handle to change</span>
                </>
              ) : (
                <>
                  Agents start no work on their own
                  <span className="text-muted-foreground">· drag the handle right to allow it</span>
                </>
              )}
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              {enabled
                ? 'Autonomous AI enabled means that unattended work may start on its own while the account is under the line.'
                : 'Autonomous AI disabled means that no agent starts on its own — every new agentic work is triggered by you manually.'}
            </TooltipContent>
          </Tooltip>}
        </div>
      </div>
    </div>
  )
}

/** How much of a window is used, and when it resets when that is known: "42% used — resets Mon 10:00". */
function usedWords(window: DriverQuotaWindow): string {
  return `${Math.round(window.percentUsed)}% used${window.resetsAtText ? `${SEP}resets ${window.resetsAtText}` : ''}`
}

/**
 * The windows the bar is not about (the session, and a model's own week), as one line each — for
 * the fallback that draws these directly when there is no bar to tuck them behind.
 */
function OtherWindow({ window }: { window: DriverQuotaWindow }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-xs">
      <span className="text-muted-foreground">{window.label}</span>
      <span className="text-muted-foreground">{usedWords(window)}</span>
    </div>
  )
}

/** Same, as a table row for the "show all limits" tooltip, so every window's columns line up. */
function OtherWindowRow({ window }: { window: DriverQuotaWindow }) {
  return (
    <tr>
      <td className="pr-3 align-baseline text-muted-foreground">{window.label}</td>
      <td className="whitespace-nowrap align-baseline text-muted-foreground">{usedWords(window)}</td>
    </tr>
  )
}

/** What the card says where Claude Code is not installed: no usage to read. */
const NOT_FOUND = 'Claude Code was not found, so usage cannot be read.'

/** Why there's no reading, in words a user can act on; `signedOut` while Claude Code itself is not logged in. */
function unavailableNote(view: QuotaView, signedOut: boolean): string | undefined {
  switch (view.unavailable) {
    case undefined:
      return undefined
    case 'no-subscription':
      // Claude Code logged out answers so too: it has no account at all.
      return signedOut ? 'Claude Code is not logged in, so there is no usage to show.' : 'This account has no subscription usage to report, so there is no boundary to measure against.'
    case 'agent-not-found':
      return NOT_FOUND
    case 'unrecognized':
      // The poller no longer gives up on this (#960), so where a reading survives, say it is
      // behind rather than that the boundary is off, which read as terminal.
      return view.windows.length
        ? "Claude Code's latest usage readout wasn't one this version recognizes, so these numbers are from the reading before it."
        : 'Claude Code reported its usage in a way this version does not recognize. Trying again shortly.'
    default:
      return view.windows.length
        ? "Couldn't refresh just now, so these numbers may be a little behind."
        : 'Claude Code could not read your usage just now. Trying again in a few minutes.'
  }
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
 * fails says why, and the handle follows the module's value again.
 */
export function useSpendOffset(serverOffset: number | undefined, save: (offset: number) => Promise<UiActionResult>): [number | undefined, (offset: number) => void, string | undefined] {
  const [local, setLocal] = useState(serverOffset)
  const [error, setError] = useState<string | undefined>()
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
      pending.current = offset
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        void save(offset).then(result => {
          if (result.ok || pending.current !== offset) return
          pending.current = null
          setError(result.error)
          if (serverOffset !== undefined) setLocal(serverOffset)
        })
      }, OFFSET_WRITE_DELAY_MS)
    },
    error,
  ]
}

/** The week's bar as a module's usage line draws it: what the bar shows comes through the context, so the component stays the same from render to render and a drag on its handle is never cut short. */
const WeekBarData = createContext<{ boundary: QuotaBoundary; percentUsed: number; others: DriverQuotaWindow[] } | null>(null)

/** The week's bar, with the stop line a module's usage line (`usage.line`) puts on it: its handle moves the line, the module saves where it rests, and a save that failed is said under the bar. */
function ModuleWeekBar({ offset: saved, onChangeOffset }: { offset?: number; onChangeOffset?: (points: number) => Promise<UiActionResult> }) {
  const data = useContext(WeekBarData)
  const [offset, setOffset, error] = useSpendOffset(saved, points => onChangeOffset?.(points) ?? Promise.resolve({ ok: true }))
  if (!data) return null
  return (
    <>
      <WeekBar {...data} {...(offset !== undefined ? { offset } : {})} {...(onChangeOffset ? { onChangeOffset: setOffset } : {})} />
      {error && (
        <p role="alert" className="text-xs text-danger">
          The limit was not saved: {error}
        </p>
      )}
    </>
  )
}

/** The Overview's usage card (`overview.card`): the account's week, read off the coding agent that says its quota, and the stop line a module puts on it. */
export function Usage({ projects }: UiCardProps) {
  const host = useModuleHost()
  const view = useQuota(host)
  // The bar has one line: the first module's, given the projects shown that have it.
  const line = useViewsAt('usage.line', undefined)[0]
  const lineProjects = line ? projects.filter(project => line.computer || line.projects.includes(project.id)) : []
  // Why the own login has no reading says nothing while runs use other accounts with readings of their own: a server's runs use the person's own computer's.
  const accounts = useAccounts(host, 'claude').view
  const others = (accounts?.accounts ?? []).filter(account => !account.own)
  const claude = useAgentStates(host).states?.find(state => state.list === 'claude')
  // Not before the accounts are read: an added account's reading stands for the own login's, and said first, the note went again.
  const note = view && accounts !== undefined && !(view.windows.length === 0 && others.length > 0) ? unavailableNote(view, claude !== undefined && loggedOut(claude)) : undefined
  // When the newest attempt failed but earlier numbers are still on screen, say how old they are.
  // A retained reading can now outlive several failures (#960), and an undated bar claims to be now.
  const staleAt = view?.unavailable !== undefined && view.windows.length > 0 ? view.readAt : undefined
  const week = view ? weekWindow(view.windows) : undefined
  // Every window, in the order Claude Code reports them — the session, the account's own week
  // (also drawn as the bar above, but worth its own line here too), and a model's own week.
  const windows = view?.windows ?? []

  return (
    <PanelGroup bare title="Usage">
      {/* A card for the bar and the windows; where it says only why there are none, that sentence is what the card holds. */}
      <Card className="space-y-4 px-4 py-3">
        {/* The bar's place, drawn while it is read and when there is a bar or a window to show: an empty one would stand as a gap over the note. */}
        {(!view || (view.boundary && week) || windows.length > 0) && (
          <Slot
            of={{ state: view ? 'fresh' : 'unknown', value: view }}
            // While it is read, what it will say: where Claude Code is known not to be installed, the sentence that says
            // so; else the week's bar as it stands, its days' line, the bar, the sentence under them.
            shape={
              claude !== undefined && notInstalled(claude) ? (
                <p className="text-sm">
                  <WordsShape words={NOT_FOUND} />
                </p>
              ) : (
                // Each a bar centred on its line, so the shapes stand 16 in from the card's edges.
                <div className="space-y-1.5">
                  <div className="flex h-4 items-center">
                    <Skeleton className="h-2 w-full" />
                  </div>
                  <div className="flex h-4 items-center">
                    <Skeleton className="h-2.5 w-full rounded-full" />
                  </div>
                  <div className="flex h-5 items-center">
                    <Skeleton className="h-3 w-2/3" />
                  </div>
                </div>
              )
            }
          >
            {() => (
              <div className="space-y-4">
                {/* Without a placeable week there is no axis to draw. Say so, loudly — no fallback (Rom):
                    this used to degrade to the week as a plain figure, which hid a real defect for weeks —
                    a reset phrasing the parser didn't know just made the panel quietly plainer, and nothing
                    anywhere said the boundary was gone. Quote the text that failed: it is the bug report. */}
                {view?.boundary && week ? (
                  line ? (
                    <WeekBarData.Provider value={{ boundary: view.boundary, percentUsed: week.percentUsed, others: windows }}>
                      <ModuleSlot package={line.package} label="usage limit">
                        <line.View projects={lineProjects} Bar={ModuleWeekBar} />
                      </ModuleSlot>
                    </WeekBarData.Provider>
                  ) : (
                    <WeekBar boundary={view.boundary} percentUsed={week.percentUsed} others={windows} />
                  )
                ) : view && view.windows.length ? (
                  <p role="alert" className="text-sm text-danger">
                    {unplaceableWeek(week, windows)}
                  </p>
                ) : null}

                {/* Normally these live behind the bar's own "show all limits" tooltip — but without a bar
                    to hide them in, they still have to show up somewhere; the windows Claude Code did
                    report are data, not a fallback, and stay regardless. */}
                {!(view?.boundary && week) && windows.length ? (
                  <div className="space-y-1 border-t border-border pt-3">
                    {windows.map(w => (
                      <OtherWindow key={w.label} window={w} />
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </Slot>
        )}

        <AddedAccountsUsage list="claude" label="Claude" />

        {note ? (
          <p className="text-sm text-muted-foreground">
            {note}
            {staleAt !== undefined ? ` Last read ${formatRelative(new Date(staleAt).toISOString())}.` : ''}
          </p>
        ) : null}
      </Card>
    </PanelGroup>
  )
}
