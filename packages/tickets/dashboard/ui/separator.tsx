import { cn } from '@openagt/ui/module'

/** A thin line between the parts of a menu. */
export function Separator({ className }: { className?: string }) {
  return <div role="separator" className={cn('h-px w-full shrink-0 bg-border', className)} />
}
