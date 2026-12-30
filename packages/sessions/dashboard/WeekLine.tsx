import type { ComponentType } from 'react'
import { cn, quotaTone } from '@openagt/ui/module'
import { adviceFor, leftOf, type Advice, type CountedAccount } from './advice.js'
import { timeUntil } from './accounts.js'

// How the week of several accounts is going together, on the Usage card (#3361): all of them at its
// top, and each coding agent's over their rows. One bar of what is left, and beside the percentage
// whether to use them more or less: what is left does not say it alone.

const ADVICE: Record<Advice, { said: string; tone: string }> = {
  'slow-down-a-lot': { said: 'Slow down a lot', tone: 'text-danger' },
  'slow-down-a-little': { said: 'Slow down a little', tone: 'text-warning' },
  'on-pace': { said: 'On pace', tone: 'text-muted-foreground' },
  'use-a-bit-more': { said: 'Use a bit more', tone: 'text-success' },
  'use-more': { said: 'Use more', tone: 'text-success' },
}

/** When the first of `accounts` takes sessions again, epoch ms; `undefined` while one takes them now. */
function outUntil(accounts: readonly CountedAccount[], now: number): number | undefined {
  const until = accounts.map(account => account.outUntil ?? now)
  return until.some(at => at <= now) ? undefined : Math.min(...until)
}

/** What to do about the pace of `accounts`; while none of them can be used there is no pace to change, and when one can again is said instead. */
function wordsFor(accounts: readonly CountedAccount[], now: number): { said: string; tone: string } {
  const until = outUntil(accounts, now)
  return until !== undefined ? { said: `Used up, resets in ${timeUntil(until, now)}`, tone: 'text-warning' } : ADVICE[adviceFor(accounts, now)]
}

export function WeekLine({
  name,
  Logo,
  accounts,
  now,
}: {
  /** Whose week it is: `Claude`, `All accounts`. */
  name: string
  Logo?: ComponentType<{ className?: string; title?: string }>
  /** The accounts that count: signed in, not refused, and read. With none, the name stands alone. */
  accounts: readonly CountedAccount[]
  now: number
}) {
  const words = accounts.length > 0 ? wordsFor(accounts, now) : undefined
  // One account's own row has the same bar.
  const left = accounts.length > 1 ? Math.round(leftOf(accounts)) : undefined
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <p className="mr-auto flex items-center gap-2 text-sm font-semibold">
          {Logo && <Logo className="size-4 shrink-0" />}
          {`${name} this week`}
        </p>
        {words && (
          <p className="text-xs font-medium tabular-nums">
            {left !== undefined && `${left}% left · `}
            <span className={words.tone}>{words.said}</span>
          </p>
        )}
      </div>
      {left !== undefined && (
        <div role="meter" aria-label={`${name} this week`} aria-valuenow={left} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${left}% left`} className={cn('h-2 overflow-hidden rounded-full', quotaTone(left).barTrack)}>
          <div className={cn('h-full rounded-full', quotaTone(left).bar)} style={{ width: `${left}%` }} />
        </div>
      )}
    </div>
  )
}
