import type { ReactNode } from 'react'
import { Checkbox, SavedMark, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn, useOpenAgentDown, useSaved } from '@openagt/ui/module'
import { ADVICE_WORDS, paceFor, type CountedAccount } from '@openagt/util-ui-components/usage'
import { ADVICE_COLOR, Speedometer, UsageBar } from '@openagt/util-ui-components/usage/react'
import { LEFT_STOPS, SPEED_STOPS, leftTogether, reachedBy, type Limit, type Limits } from '../src/limits.js'
import type { Saved } from './limits.js'

// The two limits on some accounts, a row each: its checkbox and what it stops automations at, then where the accounts
// are now, in the Usage card's own bar and speedometer, and whether that is the limit reached.

const LEFT = LEFT_STOPS.map(at => ({ value: String(at), label: `${at}% left`, at }))
const SPEED = SPEED_STOPS.map(at => ({ value: at, label: ADVICE_WORDS[at], at }))

export function LimitRows({ name, accounts, unknown, limits, now, onChange }: { /** Whose limits they are, for a screen reader: `Claude`. */ name: string; accounts: readonly CountedAccount[]; /** What stands in for how much is left where that is not known. */ unknown: string; limits: Limits; now: number; onChange: (limits: Partial<Limits>) => Promise<Saved> }) {
  const reached = reachedBy(accounts, limits, now)
  const known = accounts.length > 0 ? { left: leftTogether(accounts), ...paceFor(accounts, now) } : undefined
  return (
    <div className="flex flex-col gap-2 @max-[40rem]:gap-4">
      <LimitRow label={`${name}: stop at how much left`} limit={limits.left} stops={LEFT} reached={reached.left} onChange={left => onChange({ left })}>
        {known ? (
          <>
            <UsageBar left={known.left} color={ADVICE_COLOR[known.advice]} {...(limits.left.on ? { stopAt: limits.left.at } : {})} className="flex-1" />
            <span className="w-16 shrink-0 text-right text-xs tabular-nums">{known.left}% left</span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">{unknown}</span>
        )}
      </LimitRow>
      <LimitRow label={`${name}: stop at which speed`} limit={limits.speed} stops={SPEED} reached={reached.speed} onChange={speed => onChange({ speed })}>
        {known && (
          <span style={{ color: ADVICE_COLOR[known.advice] }} className="flex items-center gap-2 text-xs font-medium">
            <Speedometer advice={known.advice} within={known.within} className="h-7 w-10" />
            {ADVICE_WORDS[known.advice]}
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
      <div className="flex items-center gap-2 text-sm @max-[40rem]:col-span-2">
        <label className={cn('flex cursor-pointer items-center gap-2 whitespace-nowrap', !limit.on && 'text-muted-foreground')}>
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
