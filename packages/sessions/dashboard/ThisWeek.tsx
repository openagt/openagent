import type { ComponentType, ReactNode } from 'react'
import { cn, quotaTone } from '@openagt/ui/module'
import { adviceFor, leftOf, type Advice, type CountedAccount } from './advice.js'
import { timeUntil } from './accounts.js'

// The top of the Usage card (#3361): whether to use the coding agents more or less, on one scale with
// a mark for each and one for all of them, and how much is left of all their accounts, in one bar.

/** The scale, from using too much to using too little. Whole class names, as the stylesheet's build finds them in the source. */
const SCALE: { advice: Advice; said: string; tone: string }[] = [
  { advice: 'slow-down-a-lot', said: 'Slow down a lot', tone: 'bg-danger' },
  { advice: 'slow-down-a-little', said: 'Slow down a little', tone: 'bg-warning' },
  { advice: 'on-pace', said: 'On pace', tone: 'bg-success' },
  { advice: 'use-a-bit-more', said: 'Use a bit more', tone: 'bg-success' },
  { advice: 'use-more', said: 'Use more', tone: 'bg-success' },
]

/** A coding agent with its accounts that count: signed in, not refused, and read. */
export interface AgentWeek {
  /** What its accounts are, by their service: `Claude`. */
  name: string
  Logo: ComponentType<{ className?: string; title?: string }>
  accounts: readonly CountedAccount[]
}

/** When the first of `accounts` takes sessions again, epoch ms; `undefined` while one takes them now. */
function outUntil(accounts: readonly CountedAccount[], now: number): number | undefined {
  const until = accounts.map(account => account.outUntil ?? now)
  return until.some(at => at <= now) ? undefined : Math.min(...until)
}

/** Nothing before an account that counts was read. */
export function ThisWeek({ agents, now }: { agents: readonly AgentWeek[]; now: number }) {
  const read = agents.filter(agent => agent.accounts.length > 0)
  const all = read.flatMap(agent => agent.accounts)
  if (all.length === 0) return null
  // A coding agent none of whose accounts can be used now has no pace to change: when one can again is said instead.
  const out = read.flatMap(agent => {
    const until = outUntil(agent.accounts, now)
    return until !== undefined ? [{ ...agent, until }] : []
  })
  const going = read.filter(agent => outUntil(agent.accounts, now) === undefined)
  const marks: { name: string; mark: ReactNode; advice: Advice }[] = going.map(({ name, Logo, accounts }) => ({ name, mark: <Logo className="size-3.5" />, advice: adviceFor(accounts, now) }))
  if (going.length > 1)
    marks.push({ name: 'All', mark: <span className="rounded-full border border-hairline bg-card px-1.5 text-[11px] leading-4 font-semibold">All</span>, advice: adviceFor(going.flatMap(agent => agent.accounts), now) })
  return (
    <li aria-label="This week" className="col-span-full space-y-3 bg-foreground/3 px-4 py-3.5 text-xs font-medium">
      <p className="text-sm font-semibold">This week</p>
      {marks.length > 0 && (
        <ul aria-label="Advice" className="grid grid-cols-5 gap-x-0.5">
          {SCALE.map(({ advice, said, tone }) => {
            const here = marks.filter(mark => mark.advice === advice)
            return (
              <li key={advice} aria-hidden={here.length === 0} className="flex min-w-0 flex-col items-center gap-0.5 text-center">
                <span className="flex h-1.5 w-full items-center">
                  <span className={cn('w-full rounded-full', here.length > 0 ? cn('h-1.5', tone) : 'h-1 bg-foreground/10')} />
                </span>
                {here.length > 0 && (
                  <>
                    <span aria-hidden className="mt-1 flex h-4.5 items-center gap-1">
                      {here.map(({ name, mark }) => (
                        <span key={name} className="flex items-center">
                          {mark}
                        </span>
                      ))}
                    </span>
                    <span className="sr-only">{`${here.map(({ name }) => name).join(', ')}: `}</span>
                    <span className="text-balance">{said}</span>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {out.map(({ name, Logo, until }) => (
        <p key={name} className="flex items-center gap-1.5 text-warning">
          <Logo className="size-3.5" />
          {`${name} is used up, resets in ${timeUntil(until, now)}`}
        </p>
      ))}
      {/* One account's row says it already. */}
      {all.length > 1 && <Left agents={read} left={Math.round(leftOf(all))} />}
    </li>
  )
}

/** How much is left of all the accounts together: a bar with a part for each coding agent, as long as its accounts' capacity. */
function Left({ agents, left }: { agents: readonly AgentWeek[]; left: number }) {
  const parts = agents.map(agent => ({ ...agent, left: Math.round(leftOf(agent.accounts)), capacity: agent.accounts.reduce((total, account) => total + account.capacity, 0) }))
  return (
    <div className="space-y-1.5">
      <div className="flex gap-0.5">
        {parts.map(({ name, left, capacity }) => (
          <span key={name} role="meter" aria-label={name} aria-valuenow={left} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${left}% left`} style={{ flex: `${capacity} 1 0%` }} className={cn('h-1.5 min-w-0.5 overflow-hidden rounded-full', quotaTone(left).barTrack)}>
            <span className={cn('block h-full rounded-full', quotaTone(left).bar)} style={{ width: `${left}%` }} />
          </span>
        ))}
      </div>
      <p className="flex items-center gap-3">
        <span className="mr-auto">{`${left}% left`}</span>
        {/* The meters say these. */}
        {parts.length > 1 &&
          parts.map(({ name, Logo, left }) => (
            <span key={name} aria-hidden className="flex items-center gap-1.5 tabular-nums">
              <Logo className="size-3.5 text-muted-foreground" />
              {`${left}%`}
            </span>
          ))}
      </p>
    </div>
  )
}
