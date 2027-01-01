// Timestamps reach the UI as plain strings: an agent's `startedAt` from the store, a
// ticket's date read verbatim out of its filename. Nothing validates them on the way
// in, and `new Date(...).toLocaleString()` renders anything it cannot parse as the literal
// "Invalid Date" (#759). So every display site formats through here, and an absent or
// unparseable timestamp reads as the fallback instead.

/** The parsed date, or undefined when there is nothing usable to show. */
function parse(value: string | undefined): Date | undefined {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** A timestamp as local date + time, e.g. a project's last activity. */
export function formatDateTime(value: string | undefined, fallback = '—'): string {
  const date = parse(value)
  return date ? date.toLocaleString() : fallback
}

/**
 * A short local date + time, e.g. "Jul 18, 10:35 PM". For places where the timestamp is standing
 * in as a name (an unnamed session in the rail), where seconds are noise on the line that has to
 * identify the row.
 */
export function formatDateTimeShort(value: string | undefined, fallback = '—'): string {
  const date = parse(value)
  return date
    ? date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : fallback
}

/** When a step of the chat was made, as T3 Code says it: the time alone today ("7:27 PM"), with the day before that ("Nov 26, 6:13 PM"). */
export function formatClock(value: string | undefined, now: Date = new Date(), fallback = '—'): string {
  const date = parse(value)
  if (!date) return fallback
  return date.toDateString() === now.toDateString() ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : formatDateTimeShort(value, fallback)
}

/** A timestamp as a local date alone, for the denser table columns. */
export function formatDate(value: string | undefined, fallback = '—'): string {
  const date = parse(value)
  return date ? date.toLocaleDateString() : fallback
}

/**
 * A compact age (#1139): "22s ago" / "30m ago" / "5d ago" / "2w ago", the units the list of sessions
 * dates its rows in. Finer than {@link formatRelative} at both ends — it names seconds (a session
 * that ended moments ago) and never falls back to a bare date (weeks, then years, stay relative) —
 * so a row reads the same whether it finished this minute or last month. Pair it with
 * {@link formatDateTime} in a `title` for the exact moment.
 *
 * Floored, not rounded: "1m ago" should mean at least a minute has passed, not "closer to a minute
 * than to two".
 */
export function formatAge(value: string | undefined, fallback = '—'): string {
  const date = parse(value)
  if (!date) return fallback
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  // Gate on days, not weeks: at 364 days `weeks` is 52 but `days/365` floors to 0, which would
  // read "0y ago" for a full day before the year rolls over.
  if (days < 365) return `${Math.floor(days / 7)}w ago`
  return `${Math.floor(days / 365)}y ago`
}

/**
 * A timestamp as freshness (#948): "just now" / "12m ago" / "3h ago" / "2d ago", falling back
 * to the day past a week, as the Logs page names its days: "Nov 22", with the year when it is not this one's. An at-a-glance board wants "2m ago", not today's date. Floored,
 * as {@link formatAge} is: one moment reads the same age in both.
 */
export function formatRelative(value: string | undefined, fallback = '—'): string {
  const date = parse(value)
  if (!date) return fallback
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days <= 7) return `${days}d ago`
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
}

/**
 * A plain duration, floored to its largest whole unit: "2s" / "10m" / "2h" / "1d" (#960 Edit) — no
 * "ago", and no weeks: this backs the pace-deviation figure, which can never exceed the week
 * itself. Floored for the reason {@link formatAge} is: "1d" should mean a full day has passed, not
 * "close enough to one".
 */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/**
 * How long ago something began, in one short word for a row's end: "now" under a minute, then
 * {@link formatDuration}'s "2m" / "3h" / "5d". Empty when there is no date to read.
 */
export function formatSince(value: string | undefined): string {
  const date = parse(value)
  if (!date) return ''
  const ms = Date.now() - date.getTime()
  return ms < 60_000 ? 'now' : formatDuration(ms)
}

/**
 * The day of a timestamp, as a heading over a list of sessions says it: "Today", "Yesterday", else the
 * weekday and the date in the browser's own language, with the year when it is another one. Empty
 * when there is no date to read.
 */
export function formatDay(value: string | undefined, now: Date = new Date()): string {
  const day = parse(value)
  if (!day) return ''
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(now) - start(day)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', ...(day.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}

/** A span of work to the second, as a live count reads it: "9s", then "1m 5s", then "1h 2m". */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** `1 day` / `2 days`, singular only at exactly one. */
function pluralize(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

/**
 * The same duration spelled out — "1 day" / "2 hours" / "10 minutes" / "2 seconds" (#960 Edit) —
 * for a sentence (a tooltip explaining the figure {@link formatDuration} renders as "1d"), where an
 * abbreviation reads as a label rather than as prose.
 */
export function formatDurationLong(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return pluralize(seconds, 'second')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return pluralize(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return pluralize(hours, 'hour')
  return pluralize(Math.floor(hours / 24), 'day')
}

/** `8:59pm`, lowercase and unspaced — the hour and minute the reset formatters share. */
function timeOfDay(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).toLowerCase().replace(/\s+/g, '')
}

/**
 * A usage limit reset, as the week it sits under already places it: "Tue 8:59pm" (#960 Edit), not a
 * date — the bar above says which day of the week it is; naming the date again would be the
 * calendar repeating itself. Pair with {@link formatResetTooltip} for the exact moment.
 */
export function formatResetDay(at: number): string {
  const date = new Date(at)
  return `${date.toLocaleDateString(undefined, { weekday: 'short' })} ${timeOfDay(date)}`
}

/**
 * The same moment in full, for a tooltip: "Usage resets on Jul 28, 8:59pm (Europe/Berlin)". Names
 * the zone rather than leaving it implicit, since the reset is the account's own clock, and a
 * viewer working from a different one should not have to guess whether the two agree.
 */
export function formatResetTooltip(at: number): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return `Usage resets on ${formatResetMoment(at)} (${zone})`
}

/** A usage limit reset with no week around it to place it, as a chat's row says it: "Jul 28, 8:59pm". */
export function formatResetMoment(at: number): string {
  const date = new Date(at)
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${timeOfDay(date)}`
}
