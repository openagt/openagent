import type { ComponentType, CSSProperties } from 'react'
import { cn, quotaTone } from '@openagt/ui/module'
import { leftOf, paceFor, type Advice, type CountedAccount, type Pace } from './advice.js'
import { timeUntil } from './accounts.js'

// What several accounts are used for together, on the Usage card (#3361): all of them, and each
// coding agent's, in one card with the accounts (#3367). A bar says how much is left, with a flag at how
// much is needed, and a speedometer how fast it goes, with what to do about it: an amount alone does not
// say it. One colour says the advice in all of them (#3378): green for more, blue on pace, orange and red for less.
// The speedometer's other parts are pale, so that this one colour is all there is to see (#3385).

const SAID: Record<Advice, string> = {
  'slow-down-a-lot': 'Slow down a lot',
  'slow-down-a-little': 'Slow down a little',
  'on-pace': 'On pace',
  'use-a-bit-more': 'Use a bit more',
  'use-more': 'Use more',
}

/** The one colour of the bar, the advice and the part of the speedometer its needle is in. */
const COLOR: Record<Advice, string> = {
  'slow-down-a-lot': 'text-danger',
  'slow-down-a-little': 'text-warning',
  'on-pace': 'text-info-calm',
  'use-a-bit-more': 'text-success',
  'use-more': 'text-success',
}

/** When the first of `accounts` takes sessions again, epoch ms; `undefined` while one takes them now. */
function outUntil(accounts: readonly CountedAccount[], now: number): number | undefined {
  const until = accounts.map(account => account.outUntil ?? now)
  return until.some(at => at <= now) ? undefined : Math.min(...until)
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
function Speedometer({ advice, within, className }: Pick<Pace, 'advice' | 'within'> & { className: string }) {
  const part = PARTS.find(({ of }) => of.includes(advice))!
  // A tenth of the part from its edges, so that it points at no gap.
  const at = part.from + (part.to - part.from) * (0.1 + 0.8 * within)
  // The needle ends inside the arc: over it, it would cover most of its part at this size.
  return (
    <svg data-needle={Math.round(at)} viewBox="0 0 64 43" className={className} aria-hidden>
      {PARTS.map(({ from, to, of }) => {
        const start = from === 0 ? 0 : from + GAP
        const end = to === 100 ? 100 : to - GAP
        return <path key={from} d="M7.57 40.89a26 26 0 1 1 48.86 0" fill="none" stroke="currentColor" strokeWidth={8.5} pathLength={100} strokeDasharray={`${end - start} 100`} strokeDashoffset={-start} className={cn(COLOR[of[0]], of !== part.of && 'opacity-30')} />
      })}
      <g transform={`rotate(${(at / 100 - 0.5) * TURN} 32 32)`} className="fill-foreground">
        <path d="M28.6 32 30.6 13.4a1.4 1.4 0 0 1 2.8 0L35.4 32z" />
        <circle cx={32} cy={32} r={4.6} />
      </g>
    </svg>
  )
}

/** Planted in the bar where it would end on pace, at how much is needed; its cloth flies inward at the bar's end. */
function Flag({ at, className }: { at: number; className: string }) {
  return (
    <svg data-flag={Math.round(at)} viewBox="0 0 14 22" style={{ left: `${at}%` }} className={cn('absolute -bottom-0.5 -ml-px origin-[7%_50%] overflow-visible text-info-calm', at > 90 && '-scale-x-100', className)} aria-hidden>
      <path d="M1 1v20" strokeWidth={5} strokeLinecap="round" stroke="var(--behind)" />
      <path d="M1 1v20" strokeWidth={2} strokeLinecap="round" stroke="currentColor" />
      <path d="M2 1.5h10l-3 3.5 3 3.5H2z" fill="currentColor" />
    </svg>
  )
}

/**
 * Of all the accounts, one line at the top of the card. Of one agent's, its name and how much is left over
 * its bar, the speed beside both: at the left of its accounts, or over them where the card is narrow
 * (`@max-[44rem]`, as `AccountsCard.tsx` lays the two out), where the line of all the accounts has its bar
 * under it too.
 */
export function UsedTogether({
  name,
  logos,
  accounts,
  now,
}: {
  /** Whose accounts they are: `Claude`; with none, they are all the accounts, told by their logos, and drawn larger. */
  name?: string
  /** The coding agents they are of. */
  logos: readonly ComponentType<{ className?: string; title?: string }>[]
  /** The accounts that count: signed in, not refused, and read. With none, the name stands alone. */
  accounts: readonly CountedAccount[]
  now: number
}) {
  const large = name === undefined
  const title = (
    <p className={cn('flex shrink-0 items-center gap-2 text-sm font-semibold text-foreground', !large && 'self-end')}>
      {logos.map((Logo, index) => (
        <Logo key={index} className={cn('shrink-0', large ? 'size-5' : 'size-4')} />
      ))}
      {large ? <span className="sr-only">All accounts</span> : name}
    </p>
  )
  if (accounts.length === 0) return title
  const { advice, speed, within } = paceFor(accounts, now)
  const until = outUntil(accounts, now)
  const left = leftOf(accounts)
  const shown = Math.round(left)
  const none = quotaTone(0)
  return (
    // What it is drawn on, for the gap around the flag: an agent's is on the gray `AccountsCard.tsx` gives it.
    // The speed of each agent has the same width, so that their bars are as long; its name stays close to its bar where the speed is taller than both.
    <div
      style={{ '--behind': large ? 'var(--card)' : 'color-mix(in oklab, var(--foreground) 4%, var(--card))' } as CSSProperties}
      className={cn('grid items-center', COLOR[advice], large ? 'grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 gap-y-3 @max-[28rem]:gap-x-3 @[44rem]:grid-cols-[auto_minmax(0,1fr)_auto_auto]' : 'grid-cols-[minmax(0,1fr)_auto_7.25rem] gap-y-2 @[44rem]:grid-cols-[minmax(0,1fr)_auto_4.75rem]')}
    >
      {title}
      <div
        role="meter"
        aria-label={name ?? 'All accounts'}
        aria-valuenow={shown}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={`${shown}% left`}
        className={cn('relative rounded-full', large ? 'h-3 @max-[44rem]:col-span-full @max-[44rem]:row-start-2' : 'col-span-2 row-start-2 h-2 self-start', shown === 0 ? none.barTrack : 'bg-foreground/10')}
      >
        {shown > 0 && (
          <>
            <div className="h-full rounded-full bg-current" style={{ width: `${shown}%` }} />
            {/* Where the bar would end if there were just enough for this pace: one that ends before it runs out. */}
            <Flag at={Math.min(left * speed, 100)} className={large ? 'h-6' : 'h-4.5'} />
          </>
        )}
      </div>
      <p className={cn('text-right whitespace-nowrap tabular-nums', large ? 'text-xl font-semibold @max-[24rem]:text-base' : 'self-end text-xs leading-5 font-medium', shown === 0 ? none.text : 'text-foreground')}>{`${shown}% left`}</p>
      <div className={cn('text-center text-xs leading-3.5 font-medium', large ? 'whitespace-nowrap' : 'col-start-3 row-span-2 row-start-1 pl-3 @max-[44rem]:whitespace-nowrap')}>
        {until === undefined ? (
          <>
            <Speedometer advice={advice} within={within} className={cn('mx-auto mb-0.75', large ? 'h-6.5 w-9.5' : 'h-5.5 w-8')} />
            {/* Beside an agent's accounts there is more height than width: two lines leave the bar its length (#3385). */}
            <p>{SAID[advice]}</p>
          </>
        ) : (
          // None of them can be used: there is no speed to change, only when the first can again.
          <p className="font-normal text-muted-foreground">
            back in <span className="block text-sm font-semibold text-foreground">{timeUntil(until, now)}</span>
          </p>
        )}
      </div>
    </div>
  )
}
