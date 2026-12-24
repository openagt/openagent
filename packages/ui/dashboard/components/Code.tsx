import type { ReactNode } from 'react'
import { cn } from '@openagt/util-ui-elements'

/** A name a program knows a thing by (a file, a skill, a package), on a faint strip. */
export function Code({ title, className, children }: { title?: string; className?: string; children: ReactNode }) {
  return (
    <code title={title} className={cn('rounded-sm bg-muted box-decoration-clone px-1 font-mono text-xs wrap-anywhere text-foreground', className)}>
      {children}
    </code>
  )
}
