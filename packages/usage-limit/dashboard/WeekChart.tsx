import { cn } from '@openagt/ui/module'
import { limitAt } from '../src/line.js'
import { AUTOMATIONS, KEPT } from './colors.js'

// An account's week, day by day: how much of it is still kept for the person when each day ends. It
// is the limit's whole logic in one picture, and follows the slider as it is dragged.

const DAYS = [1, 2, 3, 4, 5, 6, 7]

export function WeekChart({ offset }: { offset: number }) {
  return (
    <figure>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-xs text-muted-foreground">
        <span>Kept for you at the end of each day of an account’s week</span>
        <span aria-hidden className="flex gap-4">
          {[
            [AUTOMATIONS, 'Automations can use'] as const,
            [KEPT, 'Kept for you'] as const,
          ].map(([color, name]) => (
            <span key={name} className="flex items-center gap-1.5">
              <span className={cn('size-2 rounded-xs', color)} />
              {name}
            </span>
          ))}
        </span>
      </figcaption>
      <ol aria-label="Kept for you at the end of each day of an account’s week" className="mt-3 grid grid-cols-7 gap-2 text-center text-xs">
        {DAYS.map(day => {
          const automations = limitAt((day / 7) * 100, offset)
          return (
            <li key={day}>
              <span aria-hidden className="flex h-16 flex-col gap-0.5 overflow-hidden rounded-sm">
                {automations > 0 && <span className={cn('transition-[height] duration-180', AUTOMATIONS)} style={{ height: `${automations}%` }} />}
                {automations < 100 && <span className={cn('min-h-0 flex-1', KEPT)} />}
              </span>
              <span className="mt-1.5 block text-faint-foreground">Day {day}</span>{' '}
              <span className="block font-medium tabular-nums">{Math.round(100 - automations)}%</span>
            </li>
          )
        })}
      </ol>
    </figure>
  )
}
