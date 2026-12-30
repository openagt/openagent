import { useState, type PointerEvent, type ReactNode } from 'react'
import { cn } from '@openagt/ui/module'

// The two graphs, drawn by hand: areas over the last hour, and a bar a day over the past months. Each value is also said
// under the pointer, and what the graph shows is said in words to a screen reader (`label`).

/** Whose a layer is, by its colour: the agents', everything else's, or what the computer is short of. */
export type Tone = 'agents' | 'other' | 'short'

const AREA: Record<Tone, string> = { agents: 'fill-info/20 stroke-info', other: 'fill-foreground/10 stroke-faint-foreground', short: 'fill-warning/20 stroke-warning' }
const BAR: Record<Tone, string> = { agents: 'fill-info', other: 'fill-faint-foreground', short: 'fill-warning' }
const SWATCH: Record<Tone, string> = { agents: 'bg-info', other: 'bg-faint-foreground', short: 'bg-warning' }

/** The square of a layer's colour, before its name. */
function Swatch({ tone }: { tone: Tone }) {
  return <span aria-hidden className={cn('size-2 shrink-0 rounded-[2px]', SWATCH[tone])} />
}

/** What each colour is. */
export function Legend({ items, className }: { items: { tone: Tone; words: string }[]; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground', className)}>
      {items.map(({ tone, words }) => (
        <li key={tone} className="flex items-center gap-1.5">
          <Swatch tone={tone} />
          {words}
        </li>
      ))}
    </ul>
  )
}

/** What the pointer is on, over the graph and never past its sides: `at` is how far across it is, 0 to 1. */
function Bubble({ at, title, rows }: { at: number; title: string; rows: { tone: Tone; words: string }[] }) {
  return (
    <div role="tooltip" className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border border-hairline bg-card px-2 py-1 text-xs whitespace-nowrap text-card-foreground shadow-lg" style={{ left: `${at * 100}%`, transform: `translateX(-${at * 100}%)` }}>
      <p className="text-muted-foreground">{title}</p>
      {rows.map(({ tone, words }) => (
        <p key={tone} className="flex items-center gap-1.5">
          <Swatch tone={tone} />
          {words}
        </p>
      ))}
    </div>
  )
}

/** Words under a graph, `at` a share of its width: 0 its start, 1 its end. */
interface Mark {
  at: number
  words: string
}

function Axis({ marks }: { marks: Mark[] }) {
  return (
    <div aria-hidden className="relative mt-1.5 h-4 text-xs text-faint-foreground">
      {marks.map(({ at, words }) => (
        <span key={`${at} ${words}`} className="absolute top-0 whitespace-nowrap" style={at === 1 ? { right: 0 } : { left: `${at * 100}%` }}>
          {words}
        </span>
      ))}
    </div>
  )
}

/** The graphs' own width: they are stretched to the room they get, their lines never. */
const WIDTH = 1000

/** How far across the graph the pointer is, 0 to 1. */
function across(event: PointerEvent<HTMLElement>): number {
  const { left, width } = event.currentTarget.getBoundingClientRect()
  return Math.min(1, Math.max(0, (event.clientX - left) / Math.max(1, width)))
}

export interface Layer {
  tone: Tone
  /** Its name, as the pointer says it: "your agents". */
  name: string
  values: number[]
}

/**
 * Areas on one another over the last hour, the first at the foot, each point `ats` ms since the epoch, with a line at the most
 * there is (`limit`). What goes past the graph's top (`max`) is cut there.
 */
export function AreaGraph({ ats, spanMs, layers, limit, limitWords, max, say, label, height = 112 }: { ats: number[]; spanMs: number; layers: Layer[]; limit: number; limitWords: string; max: number; say: (value: number) => string; label: string; height?: number }) {
  // Where the pointer is, not on which point: the points move on under it.
  const [pointer, setPointer] = useState<number>()
  const end = ats.at(-1) ?? 0
  const x = (at: number): number => 1 - (end - at) / spanMs
  const y = (value: number): number => height - (Math.min(value, max) / max) * height
  const tops: number[][] = []
  for (const { values } of layers) tops.push(values.map((value, at) => value + (tops.at(-1)?.[at] ?? 0)))
  const line = (tops: readonly number[]): string => tops.map((top, at) => `${(x(ats[at]!) * WIDTH).toFixed(1)},${y(top).toFixed(1)}`).join('L')
  const back = (tops: readonly number[]): string => line(tops).split('L').reverse().join('L')
  const floor = ats.map(() => 0)
  const on = pointer === undefined ? undefined : ats.reduce((best, at, index) => (Math.abs(x(at) - pointer) < Math.abs(x(ats[best]!) - pointer) ? index : best), 0)
  const minutes = on === undefined ? 0 : Math.round((end - ats[on]!) / 60_000)
  return (
    <div className="mt-3">
      <div className="relative" onPointerMove={event => setPointer(across(event))} onPointerLeave={() => setPointer(undefined)}>
        <svg role="img" aria-label={label} viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="none" className="block w-full overflow-hidden" style={{ height }}>
          {layers.map(({ tone, values }, at) =>
            // One with nothing in it would draw its line over the one under it.
            values.some(value => value > 0) ? (
              <g key={tone} className={AREA[tone]}>
                <path d={`M${line(tops[at]!)}L${back(at === 0 ? floor : tops[at - 1]!)}Z`} stroke="none" />
                <path d={`M${line(tops[at]!)}`} fill="none" strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </g>
            ) : null,
          )}
          <line x1={0} x2={WIDTH} y1={height} y2={height} className="stroke-hairline" vectorEffect="non-scaling-stroke" />
          <line x1={0} x2={WIDTH} y1={y(limit)} y2={y(limit)} className="stroke-foreground/45" vectorEffect="non-scaling-stroke" />
        </svg>
        <span aria-hidden className="pointer-events-none absolute right-0 -translate-y-full text-xs text-muted-foreground" style={{ top: y(limit) }}>
          {limitWords}
        </span>
        {on !== undefined && (
          <>
            <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-foreground/40" style={{ left: `${x(ats[on]!) * 100}%` }} />
            <Bubble at={x(ats[on]!)} title={minutes === 0 ? 'Now' : `${minutes} min ago`} rows={layers.map(({ tone, name, values }) => ({ tone, words: `${say(values[on]!)} ${name}` })).reverse()} />
          </>
        )}
      </div>
      <Axis marks={[{ at: 0, words: `${Math.round(spanMs / 60_000)} min ago` }, { at: 1, words: 'now' }]} />
    </div>
  )
}

/** A bar of a {@link BarGraph}: a day, or a week. */
export interface Bar {
  key: string
  /** What it is of, as the pointer says it: "December 30". */
  title: string
  /** Under the graph where it begins something: a month. */
  mark?: string
  /** Its parts, the first at the foot; none where nothing is known. */
  parts: { tone: Tone; value: number; words: string }[]
}

/** The least room between the starts of two words under a graph, as a share of it: enough on a phone too. */
const MARKS_APART = 0.18

/** The words that have room, today's first: of months closer than that, every second or third is named. */
function marksOf(bars: readonly Bar[]): Mark[] {
  const kept: Mark[] = [{ at: 1, words: 'today' }]
  for (const [index, { mark }] of [...bars.entries()].reverse()) {
    const at = index / bars.length
    if (mark !== undefined && kept[0]!.at - at >= MARKS_APART) kept.unshift({ at, words: mark })
  }
  return kept
}

/** A bar a day, side by side, with a line at `limit`. */
export function BarGraph({ bars, max, limit, label, height = 96 }: { bars: Bar[]; max: number; limit?: number; label: string; height?: number }) {
  const [pointer, setPointer] = useState<number>()
  const on = pointer === undefined ? undefined : Math.min(bars.length - 1, Math.floor(pointer * bars.length))
  const wide = WIDTH / bars.length
  const tall = (value: number): number => (Math.min(value, max) / max) * height
  const shown = on === undefined ? undefined : bars[on]
  return (
    <div className="mt-3">
      <div className="relative" onPointerMove={event => setPointer(across(event))} onPointerLeave={() => setPointer(undefined)}>
        <svg role="img" aria-label={label} viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="none" className="block w-full overflow-hidden" style={{ height }}>
          {on !== undefined && <rect x={on * wide} width={wide} y={0} height={height} className="fill-foreground/8" />}
          {bars.map(({ key, parts }, at) => {
            let foot = height
            return parts.map(({ tone, value }) => {
              const top = foot - tall(value)
              const part = <rect key={`${key} ${tone}`} x={at * wide + wide * 0.12} width={wide * 0.76} y={top} height={foot - top} className={BAR[tone]} />
              foot = top
              return part
            })
          })}
          <line x1={0} x2={WIDTH} y1={height} y2={height} className="stroke-hairline" vectorEffect="non-scaling-stroke" />
          {limit !== undefined && <line x1={0} x2={WIDTH} y1={height - tall(limit)} y2={height - tall(limit)} className="stroke-foreground/45" vectorEffect="non-scaling-stroke" />}
        </svg>
        {shown && <Bubble at={(on! + 0.5) / bars.length} title={shown.title} rows={shown.parts.length > 0 ? [...shown.parts].reverse() : []} />}
      </div>
      <Axis marks={marksOf(bars)} />
    </div>
  )
}

/** A part of the card or the page, a hairline over it from inset to inset. */
export function Part({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('relative px-4 py-4 text-sm before:absolute before:top-0 before:right-4 before:left-4 before:h-px before:bg-hairline', className)}>{children}</div>
}
