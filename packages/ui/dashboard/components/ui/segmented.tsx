'use client'
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group'
import { Radio } from '@base-ui/react/radio'
import { cn } from '../../lib/utils.js'

/**
 * One pick among a few short words that all stay in view, as a track of segments: the picked one a
 * card on the track, as the filter chips draw theirs. A radio group: the arrow keys move the pick,
 * and a screen reader says the group's name and each word. `null` picks none of them (no model
 * pinned). `sm` is the box's menu's: a step smaller, and the segments wrap where the row is narrow, filling each line on a phone.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  size = 'md',
  className,
}: {
  label: string
  value: T | null
  options: readonly { value: T; label: string; /** Said on its hover. */ description?: string | undefined; disabled?: boolean | undefined }[]
  onChange: (next: T) => void
  disabled?: boolean | undefined
  size?: 'md' | 'sm'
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
      {options.map(option => (
        <Radio.Root
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          {...(option.description !== undefined ? { title: option.description } : {})}
          className={cn(
            'focus-ring flex flex-1 items-center justify-center rounded-md font-medium whitespace-nowrap transition-[color,background-color,box-shadow] data-[disabled]:opacity-50',
            size === 'sm' ? 'h-6 flex-none px-2 text-xs max-md:h-9 max-md:flex-1 max-md:px-1.5' : 'h-7 px-3 text-sm max-md:h-10',
            'text-muted-foreground pointer-fine:hover:text-foreground data-[checked]:bg-card data-[checked]:text-foreground data-[checked]:shadow-sm data-[checked]:ring-1 data-[checked]:ring-hairline',
          )}
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroupPrimitive>
  )
}
