import type { ReactNode } from 'react'
import { projectInitials } from '@openagt/projects/browser'
import type { ProjectColor } from '@openagt/projects'
import { useProjectColor } from '../lib/project-colors.js'
import { cn } from '../lib/utils.js'

/**
 * A project's mark, a rounded square: its picture where it has one, else the first two letters of
 * its name on its colour (Settings › Project › General; with none picked, one of the eight no other
 * project has). The rail, the box's button and its menu draw it alike. `children`
 * stands in for the letters, on the muted fill: the agent's pick (✦), a repo that is no project yet.
 * `small`: drawn 16 square, as a row's icon in the jump, with its first letter alone, which the type's smallest step fits.
 */
export function ProjectMark({ project, children, small = false, className }: { project?: { id: string; name: string; color?: ProjectColor | undefined; logo?: string | undefined } | undefined; children?: ReactNode; small?: boolean; className?: string }) {
  const color = useProjectColor(project ?? NO_PROJECT)
  const base = cn('flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-md text-xs leading-none font-semibold select-none', small && 'size-4 rounded-sm', className)
  if (project?.logo && children === undefined) return <img data-project-mark src={project.logo} alt="" aria-hidden className={cn(base, 'object-cover')} />
  const coloured = project !== undefined && children === undefined
  return (
    <span data-project-mark aria-hidden className={cn(base, coloured ? 'text-white' : 'bg-muted text-muted-foreground')} style={coloured ? { backgroundColor: color } : undefined}>
      {children ?? (project ? projectInitials(project.name).slice(0, small ? 1 : undefined) : null)}
    </span>
  )
}

/** Stands in for no project: the hook is asked all the same. */
const NO_PROJECT = { id: '' }
