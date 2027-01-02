import { cn } from '@openagt/ui/module'
import type { Advice, Pace } from '../src/accounts/advice.js'

// How fast accounts are used (`advice.ts`), as a speedometer: on the Usage card, and beside the limit on it in
// Settings › Usage limit. Its other parts are pale, so that the advice's one colour is all there is to see (#3385).

/** The one colour of the bar, the advice and the part of the speedometer its needle is in. */
export const ADVICE_COLOR: Readonly<Record<Advice, string>> = {
  'slow-down-a-lot': 'text-danger',
  'slow-down-a-little': 'text-warning',
  'on-pace': 'text-info-calm',
  'use-a-bit-more': 'text-success',
  'use-more': 'text-success',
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

/** Its needle is always in the part of the advice, as far in it as the pace is: the advice counts more than the speed, such as what a reset is about to lose. */
export function Speedometer({ advice, within, className }: Pick<Pace, 'advice' | 'within'> & { className: string }) {
  const part = PARTS.find(({ of }) => of.includes(advice))!
  // A tenth of the part from its edges, so that it points at no gap.
  const at = part.from + (part.to - part.from) * (0.1 + 0.8 * within)
  // The needle ends inside the arc: over it, it would cover most of its part at this size.
  return (
    <svg data-needle={Math.round(at)} viewBox="0 0 64 43" className={className} aria-hidden>
      {PARTS.map(({ from, to, of }) => {
        const start = from === 0 ? 0 : from + GAP
        const end = to === 100 ? 100 : to - GAP
        return <path key={from} d="M7.57 40.89a26 26 0 1 1 48.86 0" fill="none" stroke="currentColor" strokeWidth={8.5} pathLength={100} strokeDasharray={`${end - start} 100`} strokeDashoffset={-start} className={cn(ADVICE_COLOR[of[0]], of !== part.of && 'opacity-30')} />
      })}
      <g transform={`rotate(${(at / 100 - 0.5) * TURN} 32 32)`} className="fill-foreground">
        <path d="M28.6 32 30.6 13.4a1.4 1.4 0 0 1 2.8 0L35.4 32z" />
        <circle cx={32} cy={32} r={4.6} />
      </g>
    </svg>
  )
}
