import type { CSSProperties } from 'react'
import type { Advice, Pace } from './advice.js'

// How much is left of accounts, as a bar, and how fast they are used, as a speedometer. They are drawn in the colours
// of the page's own variables (`--success`, `--warning`, `--danger`, `--info-calm`, `--foreground`), with no class of
// their own, so that whatever draws them builds no stylesheet for them; `className` is for their size and place.

/** The one colour of the bar, the advice and the part of the speedometer its needle is in (#3378). */
export const ADVICE_COLOR: Readonly<Record<Advice, string>> = {
  'slow-down-a-lot': 'var(--danger)',
  'slow-down-a-little': 'var(--warning)',
  'on-pace': 'var(--info-calm)',
  'use-a-bit-more': 'var(--success)',
  'use-more': 'var(--success)',
}

const mixed = (color: string, percent: number): string => `color-mix(in oklab, ${color} ${percent}%, transparent)`

/** How much is left, a whole percent, full and empty like a battery: pale red once nothing is (#3230). */
export function UsageBar({
  left,
  color,
  label,
  large = false,
  flagAt,
  behind,
  stopAt,
  className,
}: {
  left: number
  color: string
  /** What it is of, for a screen reader; with none, words beside it say how much is left. */
  label?: string
  large?: boolean
  /** Where it would end on pace, 0-100: a flag is planted there, while anything is left. */
  flagAt?: number
  /** The colour it is drawn on, for the gap around the flag. */
  behind?: string
  /** What is to be left at the least, 0-100: a line across it. */
  stopAt?: number
  className?: string
}) {
  const meter = label === undefined ? { 'aria-hidden': true } : { role: 'meter', 'aria-label': label, 'aria-valuenow': left, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuetext': `${left}% left` }
  return (
    <div {...meter} className={className} style={{ position: 'relative', height: large ? '0.75rem' : '0.5rem', borderRadius: 9999, background: left === 0 ? mixed('var(--danger)', 20) : mixed('var(--foreground)', 10) }}>
      {left > 0 && <div style={{ width: `${left}%`, height: '100%', borderRadius: 9999, background: color }} />}
      {left > 0 && flagAt !== undefined && <Flag at={flagAt} height={large ? '1.5rem' : '1.125rem'} behind={behind} />}
      {stopAt !== undefined && <span data-stop={stopAt} style={{ position: 'absolute', top: '50%', left: `${stopAt}%`, width: 2, height: '1rem', borderRadius: 9999, background: mixed('var(--foreground)', 70), transform: 'translate(-50%, -50%)' }} />}
    </div>
  )
}

/** Planted in the bar where it would end on pace (#3410); its cloth flies inward at the bar's end. */
function Flag({ at, height, behind }: { at: number; height: string; behind: string | undefined }) {
  const style: CSSProperties = { position: 'absolute', bottom: '-0.125rem', left: `${at}%`, height, marginLeft: -1, overflow: 'visible', color: 'var(--info-calm)', ...(at > 90 ? { transform: 'scaleX(-1)', transformOrigin: '7% 50%' } : {}) }
  return (
    <svg data-flag={Math.round(at)} viewBox="0 0 14 22" style={style} aria-hidden>
      {behind !== undefined && <path d="M1 1v20" strokeWidth={5} strokeLinecap="round" stroke={behind} />}
      <path d="M1 1v20" strokeWidth={2} strokeLinecap="round" stroke="currentColor" />
      <path d="M2 1.5h10l-3 3.5 3 3.5H2z" fill="currentColor" />
    </svg>
  )
}

/** The speedometer's parts, in hundredths of its arc, each in the colour of its advice; "on pace" is at the top. */
const PARTS: readonly { from: number; to: number; of: readonly [Advice, ...Advice[]] }[] = [
  { from: 0, to: 40, of: ['use-more', 'use-a-bit-more'] },
  { from: 40, to: 60, of: ['on-pace'] },
  { from: 60, to: 80, of: ['slow-down-a-little'] },
  { from: 80, to: 100, of: ['slow-down-a-lot'] },
]
/** Half of the gap between two parts, in the same hundredths. */
const GAP = 1.5
/** How far the arc goes, in degrees: on below the middle, so that the needle never lies flat at its end. */
const TURN = 220

/** How fast they are used. Its parts but the advice's are pale, so that its one colour is all there is to see (#3385). Its needle is always in the part of the advice, as far in it as the pace is: the advice counts more than the speed, such as what a reset is about to lose. */
export function Speedometer({ advice, within, className }: Pick<Pace, 'advice' | 'within'> & { className?: string }) {
  const part = PARTS.find(({ of }) => of.includes(advice))!
  // A tenth of the part from its edges, so that it points at no gap.
  const at = part.from + (part.to - part.from) * (0.1 + 0.8 * within)
  // The needle ends inside the arc: over it, it would cover most of its part at this size.
  return (
    <svg data-needle={Math.round(at)} viewBox="0 0 64 43" className={className} aria-hidden>
      {PARTS.map(({ from, to, of }) => {
        const start = from === 0 ? 0 : from + GAP
        const end = to === 100 ? 100 : to - GAP
        return <path key={from} d="M7.57 40.89a26 26 0 1 1 48.86 0" fill="none" stroke={ADVICE_COLOR[of[0]]} strokeWidth={8.5} pathLength={100} strokeDasharray={`${end - start} 100`} strokeDashoffset={-start} {...(of !== part.of ? { opacity: 0.3 } : {})} />
      })}
      <g transform={`rotate(${(at / 100 - 0.5) * TURN} 32 32)`} fill="var(--foreground)">
        <path d="M28.6 32 30.6 13.4a1.4 1.4 0 0 1 2.8 0L35.4 32z" />
        <circle cx={32} cy={32} r={4.6} />
      </g>
    </svg>
  )
}
