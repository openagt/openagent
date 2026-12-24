import { useCallback, useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { cn } from '../../lib/utils.js'
import { Switch } from './switch.js'

// "✓ Saved" (#3142): the confirmation of a setting that is stored as it is changed. It stands next to
// the control that was used, moves nothing around it, and goes by itself.

/** How long a save reads as just made. */
export const SAVED_MS = 3_000

/** What a save answers, as far as its confirmation goes: whether the change is stored. */
export interface SaveOutcome {
  ok: boolean
}

/**
 * Whether a setting was just saved. `confirm` takes a save as it goes and answers what it answers:
 * once the change is stored, `saved` holds for {@link SAVED_MS}. A new save, one that fails and `reset` (the
 * field is typed into again) end it at once.
 */
export function useSaved(): { saved: boolean; confirm: <T extends SaveOutcome>(save: Promise<T>) => Promise<T>; reset: () => void } {
  // How many saves landed since the last end: another one starts the time again.
  const [landed, setLanded] = useState(0)
  useEffect(() => {
    if (landed === 0) return
    const timer = setTimeout(() => setLanded(0), SAVED_MS)
    return () => clearTimeout(timer)
  }, [landed])
  const reset = useCallback(() => setLanded(0), [])
  const confirm = useCallback(async <T extends SaveOutcome>(save: Promise<T>): Promise<T> => {
    setLanded(0)
    const outcome = await save
    setLanded(was => (outcome.ok ? was + 1 : 0))
    return outcome
  }, [])
  return { saved: landed > 0, confirm, reset }
}

/** The confirmation itself, drawn while {@link useSaved} says so. `under`: under the control's right end, in the room below it, where its parent is `relative`; else in line. */
export function SavedMark({ under = false, className }: { under?: boolean; className?: string }) {
  return (
    <span role="status" className={cn('pointer-events-none inline-flex shrink-0 items-center gap-1 text-xs leading-4 font-normal whitespace-nowrap text-muted-foreground transition-opacity starting:opacity-0', under && 'absolute top-full right-0 mt-1', className)}>
      <Check className="size-3.5 text-success" aria-hidden />
      Saved
    </span>
  )
}

/** A switch whose change is saved at once, and confirmed under it. */
export function SavedSwitch({ onSwitch, className, ...props }: { checked: boolean; disabled?: boolean; 'aria-label': string; className?: string; /** Saves it. */ onSwitch: (on: boolean) => Promise<SaveOutcome> }) {
  const { saved, confirm } = useSaved()
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      <Switch {...props} onCheckedChange={next => void confirm(onSwitch(next === true))} />
      {saved && <SavedMark under />}
    </span>
  )
}
