'use client'
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group'
import { Radio } from '@base-ui/react/radio'
import type { ReactNode } from 'react'
import { cn } from '../../lib/utils.js'

/** A segment of a {@link Segmented} track, for a press beside its radios (`more`); lit, with `data-checked` on it. */
export function segmentClass(size: 'md' | 'sm' = 'md'): string {
  return cn(
    'focus-ring flex flex-1 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[color,background-color,box-shadow] data-[disabled]:opacity-50',
    size === 'sm' ? 'h-6 flex-none px-2 text-xs max-md:h-9 max-md:flex-1 max-md:px-1.5' : 'h-7 px-3 text-sm max-md:h-10',
    'text-muted-foreground pointer-fine:hover:text-foreground data-[checked]:bg-card data-[checked]:text-foreground data-[checked]:shadow-sm data-[checked]:ring-1 data-[checked]:ring-hairline',
  )
}

/** A segment that says why it is off: as wide as its words, the reason on a second line where the track is narrower than both. */
const WHY_CLASS = 'h-auto max-w-full min-w-0 flex-wrap justify-start gap-y-0 py-0.5 data-[disabled]:opacity-100 max-md:h-auto max-md:flex-auto'

/**
 * One pick among a few short words that all stay in view, as a track of segments: the picked one a
 * card on the track, as the filter chips draw theirs. A radio group: the arrow keys move the pick,
 * and a screen reader says the group's name and each word. `null` picks none of them (no model
 * pinned). `sm` is the box's menu's: a step smaller, and the segments wrap where the row is narrow, filling each line on a phone.
 * `more` is a press at the track's end that holds the picks not in view, a menu's button drawn as a segment ({@link segmentClass});
 * `lead` one at its start, a pick of its own that a menu holds (the Context row's cap, before its full window).
 * A segment may lead with its `icon` (an agent's mark), hidden from a screen reader: its name stays its word.
 * One that is off may say `why` after its words, which are greyed where it is not.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  size = 'md',
  more,
  lead,
  className,
}: {
  label: string
  value: T | null
  options: readonly { value: T; /** Its words; more than words where a segment says a second thing to a screen reader alone (how much of an account is left). */ label: ReactNode; /** Drawn before its words. */ icon?: ReactNode; /** Said on its hover. */ description?: string | undefined; disabled?: boolean | undefined; /** Why it is off, in view: "Limited: resets in 2 h". */ why?: string | undefined }[]
  onChange: (next: T) => void
  disabled?: boolean | undefined
  size?: 'md' | 'sm'
  more?: ReactNode
  lead?: ReactNode
  className?: string
}) {
  return (
    <RadioGroupPrimitive
      aria-label={label}
      value={value}
      disabled={disabled}
      onValueChange={next => onChange(next as T)}
      className={cn('inline-flex gap-0.5 rounded-lg bg-accent p-0.5', size === 'sm' && 'max-w-full flex-wrap', className)}
    >
      {lead}
      {options.map(option => (
        <Radio.Root
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          {...(option.description !== undefined ? { title: option.description } : {})}
          className={cn(segmentClass(size), option.why !== undefined && [WHY_CLASS, size === 'sm' ? 'min-h-6 max-md:min-h-9' : 'min-h-7 max-md:min-h-10'])}
        >
          {option.why === undefined ? (
            <>
              {option.icon}
              {option.label}
            </>
          ) : (
            <>
              <span className="flex max-w-full min-w-0 items-center gap-1.5 opacity-50">
                {option.icon}
                {option.label}
              </span>
              <span className="shrink-0 font-normal">
                <span className="sr-only">, </span>
                {option.why}
              </span>
            </>
          )}
        </Radio.Root>
      ))}
      {more}
    </RadioGroupPrimitive>
  )
}
