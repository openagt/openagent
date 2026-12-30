import type { ComponentType } from 'react'
import { cn, quotaTone } from '@openagt/ui/module'
import { A_LOT, leftOf, paceFor, type Advice, type CountedAccount } from './advice.js'
import { timeUntil } from './accounts.js'

// What several accounts are used for together, on the Usage card (#3361): all of them, and each
// coding agent's. A bar says how much is left, with a flag at how much is needed, and a speedometer
// beside it how fast it goes, with what to do about it: an amount alone does not say it.

const SAID: Record<Advice, string> = {
  'slow-down-a-lot': 'Slow down a lot',
  'slow-down-a-little': 'Slow down a little',
  'on-pace': 'On pace',
  'use-a-bit-more': 'Use a bit more',
  'use-more': 'Use more',
}

/** How many times the speed that lasts is orange; from there it reddens, up to what "a lot" too fast is. */
const ORANGE = 1.15

const blend = (from: string, to: string, share: number): string => `color-mix(in oklch, var(${to}) ${Math.round(100 * share)}%, var(${from}))`

/** The one colour of the bar, the speedometer and the advice: green up to the speed that lasts, then orange, then red. */
function colorOf(speed: number): string {
  if (speed <= 1) return 'var(--success)'
  if (speed < ORANGE) return blend('--success', '--warning', (speed - 1) / (ORANGE - 1))
  return blend('--warning', '--danger', Math.min((speed - ORANGE) / (A_LOT - ORANGE), 1))
}

/** When the first of `accounts` takes sessions again, epoch ms; `undefined` while one takes them now. */
function outUntil(accounts: readonly CountedAccount[], now: number): number | undefined {
  const until = accounts.map(account => account.outUntil ?? now)
  return until.some(at => at <= now) ? undefined : Math.min(...until)
}

/** Half a turn from nothing to twice the speed that lasts, which is marked at its top. */
function Speedometer({ speed, className }: { speed: number; className: string }) {
  const at = Math.min(speed, 2) / 2
  const arc = { d: 'M7 31a24 24 0 0 1 48 0', fill: 'none', strokeWidth: 6.5, pathLength: 100 }
  return (
    <svg data-speed={speed.toFixed(2)} viewBox="0 0 62 35" className={className} aria-hidden>
      <path {...arc} className="stroke-foreground/10" />
      {at > 0 && <path {...arc} stroke="currentColor" strokeDasharray={`${at * 100} 100`} />}
      <path d="M31 2v10" strokeWidth={1.8} strokeLinecap="round" className="stroke-foreground" />
      <path d="M31 31V13.2" strokeWidth={1.9} strokeLinecap="round" transform={`rotate(${at * 180 - 90} 31 31)`} className="stroke-foreground" />
      <circle cx={31} cy={31} r={2.9} className="fill-foreground" />
    </svg>
  )
}

/** Planted in the bar at how much is needed for the pace. */
function Flag({ at, className }: { at: number; className: string }) {
  return (
    <svg data-flag={Math.round(at)} viewBox="0 0 14 22" style={{ left: `${at}%` }} className={cn('absolute -bottom-0.5 -ml-px', className)} aria-hidden>
      <path d="M1 1v20" strokeWidth={2} strokeLinecap="round" className="stroke-foreground" />
      <path d="M2 1.5h10l-3 3.5 3 3.5H2z" className="fill-foreground" />
    </svg>
  )
}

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
    <p className={cn('mr-auto flex items-center gap-2 font-semibold', large ? 'text-xl' : 'text-sm')}>
      {logos.map((Logo, index) => (
        <Logo key={index} className={cn('shrink-0', large ? 'size-5' : 'size-4')} />
      ))}
      {large ? <span className="sr-only">All accounts</span> : name}
    </p>
  )
  if (accounts.length === 0) return <div className="px-4 py-3">{title}</div>
  const { advice, speed } = paceFor(accounts, now)
  const until = outUntil(accounts, now)
  const left = leftOf(accounts)
  const shown = Math.round(left)
  const none = quotaTone(0)
  return (
    <div style={{ color: colorOf(speed) }} className={cn('grid items-center gap-x-4 pr-3 pl-4', large ? 'grid-cols-[minmax(0,1fr)_7.5rem] py-4' : 'grid-cols-[minmax(0,1fr)_6.5rem] py-3')}>
      <div className={large ? 'space-y-4' : 'space-y-3'}>
        <div className="flex items-center gap-3 text-foreground">
          {title}
          <p className={cn('tabular-nums', large ? 'text-xl font-semibold' : 'text-xs font-medium', shown === 0 && none.text)}>{`${shown}% left`}</p>
        </div>
        <div role="meter" aria-label={name ?? 'All accounts'} aria-valuenow={shown} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${shown}% left`} className={cn('relative rounded-full', large ? 'h-3.5' : 'h-2.5', shown === 0 ? none.barTrack : 'bg-foreground/10')}>
          {shown > 0 && (
            <>
              <div className="h-full rounded-full bg-current" style={{ width: `${shown}%` }} />
              {/* Where the bar would end if there were just enough for this pace: one that ends before it runs out. */}
              <Flag at={Math.min(left * speed, 100)} className={large ? 'h-7' : 'h-5.5'} />
            </>
          )}
        </div>
      </div>
      {until === undefined ? (
        <div className={cn('text-center font-medium', large ? 'text-sm' : 'text-xs')}>
          <Speedometer speed={speed} className={cn('mx-auto mb-1', large ? 'h-15 w-27' : 'h-11 w-19.5')} />
          <p className={cn('whitespace-nowrap', advice === 'on-pace' && 'text-muted-foreground')}>{SAID[advice]}</p>
        </div>
      ) : (
        // None of them can be used: there is no speed to change, only when the first can again.
        <p className={cn('text-center text-muted-foreground', large ? 'text-sm' : 'text-xs')}>
          back in <span className={cn('block font-semibold whitespace-nowrap text-foreground', large ? 'text-xl' : 'text-base')}>{timeUntil(until, now)}</span>
        </p>
      )}
    </div>
  )
}
