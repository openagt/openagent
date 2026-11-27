import type { ReactNode } from 'react'
import { projectColorOf, projectInitials, type ProjectColor } from '@openagt/hooks'
import { cn } from '../lib/utils.js'

/**
 * A project's mark, a rounded square: its picture where it has one, else the first two letters of
 * its name on its colour (Settings › Project › General; with none picked, one of the eight, the same
 * for a project every time). The rail, the box's button and its menu draw it alike. `children`
 * stands in for the letters, on the muted fill: the agent's pick (✦), a repo that is no project yet.
 */
export function ProjectMark({ project, children, className }: { project?: { id: string; name: string; color?: ProjectColor | undefined; logo?: string | undefined } | undefined; children?: ReactNode; className?: string }) {
  const base = cn('flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-md text-xs leading-none font-semibold select-none', className)
  if (project?.logo && children === undefined) return <img data-project-mark src={project.logo} alt="" aria-hidden className={cn(base, 'object-cover')} />
  const coloured = project !== undefined && children === undefined
  return (
    <span data-project-mark aria-hidden className={cn(base, coloured ? 'text-white' : 'bg-muted text-muted-foreground')} style={coloured ? { backgroundColor: projectColorOf(project) } : undefined}>
      {children ?? (project ? projectInitials(project.name) : null)}
    </span>
  )
}
