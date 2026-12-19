import { cn } from '../../lib/utils.js'

/** How many of something wait on the person, in an orange bubble: a project's on the rail, the updates out on Settings' Updates row. For the eye alone: what it stands on says it in words. */
export function CountBubble({ count, className }: { count: number; className?: string }) {
  return (
    <span aria-hidden data-count className={cn('flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warning px-1 text-xs leading-none font-bold text-background tabular-nums', className)}>
      {count > 99 ? '99+' : count}
    </span>
  )
}
