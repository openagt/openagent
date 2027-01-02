import type { ReactNode } from 'react'
import { Checkbox, SavedMark, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn, usageTone, useOpenAgentDown, useSaved } from '@openagt/ui/module'
import { ADVICE_COLOR, Speedometer } from '@openagt/sessions/parts'
import { ADVICE_WORDS, paceFor, type CountedAccount } from '@openagt/sessions/browser'
import { LEFT_STOPS, SPEED_STOPS, leftTogether, reachedBy, type Limit, type Limits } from '../src/limits.js'
import type { Saved } from './limits.js'

// The two limits on some accounts, a row each: its checkbox and what it stops automations at, then where the accounts
// are now, in the Usage card's own bar and speedometer, and whether that is the limit reached.

const LEFT = LEFT_STOPS.map(at => ({ value: String(at), label: `${at}% left`, at }))
const SPEED = SPEED_STOPS.map(at => ({ value: at, label: ADVICE_WORDS[at], at }))

export function LimitRows({ name, accounts, unknown, limits, now, onChange }: { /** Whose limits they are, for a screen reader: `Claude`. */ name: string; accounts: readonly CountedAccount[]; /** What stands in for how much is left where that is not known. */ unknown: string; limits: Limits; now: number; onChange: (limits: Partial<Limits>) => Promise<Saved> }) {
  const reached = reachedBy(accounts, limits, now)
  const pace = accounts.length > 0 ? paceFor(accounts, now) : undefined
  const left = accounts.length > 0 ? leftTogether(accounts) : undefined
  return (
    <div className="flex flex-col gap-2 @max-[40rem]:gap-4">
      <LimitRow label={`${name}: stop at how much left`} limit={limits.left} stops={LEFT} reached={reached.left} onChange={left => onChange({ left })}>
        {left === undefined ? (
          <span className="text-xs text-muted-foreground">{unknown}</span>
        ) : (
          <>
            <span aria-hidden className={cn('relative h-2 flex-1 rounded-full', usageTone(left).barTrack)}>
              <span className={cn('absolute inset-y-0 left-0 rounded-full', usageTone(left).bar)} style={{ width: `${left}%` }} />
              {limits.left.on && <span data-stop className="absolute top-1/2 h-4 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/70" style={{ left: `${limits.left.at}%` }} />}
            </span>
            <span className="w-16 shrink-0 text-right text-xs tabular-nums">{left}% left</span>
          </>
        )}
      </LimitRow>
      <LimitRow label={`${name}: stop at which speed`} limit={limits.speed} stops={SPEED} reached={reached.speed} onChange={speed => onChange({ speed })}>
        {pace && (
          <span className={cn('flex items-center gap-2.5 text-xs font-medium', ADVICE_COLOR[pace.advice])}>
            <Speedometer advice={pace.advice} within={pace.within} className="h-7 w-10" />
            {ADVICE_WORDS[pace.advice]}
          </span>
        )}
      </LimitRow>
    </div>
  )
}

function LimitRow<At>({ label, limit, stops, reached, onChange, children }: { label: string; limit: Limit<At>; stops: readonly { value: string; label: string; at: At }[]; reached: boolean; onChange: (limit: Limit<At>) => Promise<Saved>; children: ReactNode }) {
  const down = useOpenAgentDown()
  const { saved, confirm } = useSaved()
  const change = (to: Partial<Limit<At>>): void => void confirm(onChange({ ...limit, ...to }))
  return (
    <div role="group" aria-label={label} className="grid grid-cols-[minmax(0,1fr)_4rem] items-center gap-x-4 gap-y-1 @[40rem]:grid-cols-[17.5rem_minmax(0,1fr)_4rem] @[40rem]:gap-x-6">
      <div className="flex items-center gap-2.5 text-sm @max-[40rem]:col-span-2">
        <label className={cn('flex cursor-pointer items-center gap-2.5 whitespace-nowrap', !limit.on && 'text-muted-foreground')}>
          <Checkbox checked={limit.on} disabled={down} onCheckedChange={on => change({ on: on === true })} />
          Stop at
        </label>
        <Select items={stops} value={stops.find(({ at }) => at === limit.at)!.value} disabled={down || !limit.on} onValueChange={value => change({ at: stops.find(stop => stop.value === value)!.at })}>
          <SelectTrigger aria-label={label} className="w-44 bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {stops.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={cn('flex h-8 items-center', !limit.on && 'opacity-50')}>{children}</div>
      {/* Where it was just changed, that it is saved, then again whether it is reached. */}
      <span className="flex justify-end text-xs font-medium text-warning">{saved ? <SavedMark /> : reached && 'Reached'}</span>
    </div>
  )
}
