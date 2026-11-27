import type { ReactNode } from 'react'
import { cn } from '../lib/utils.js'

/** The two letters a project without a logo is marked by: its name's first two, or its two words' first ones. */
export function markLetters(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.length >= 2) return `${words[0]![0]}${words[1]![0]}`.toUpperCase()
  return (words[0] ?? name).slice(0, 2).toUpperCase()
}

/**
 * A project's mark, a rounded square: its logo where it has one, else the first two letters of its
 * name on its colour, else on the muted fill. `children` stands in for the letters: the agent's
 * pick (✦), a repo that is no project yet.
 */
export function ProjectMark({ project, children, className }: { project?: { name: string; color?: string | undefined; logo?: string | undefined } | undefined; children?: ReactNode; className?: string }) {
  const base = cn('flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-md text-[0.5625rem] leading-none font-semibold select-none', className)
  if (project?.logo) return <img data-project-mark src={project.logo} alt="" aria-hidden className={cn(base, 'object-cover')} />
  const coloured = project?.color !== undefined && children === undefined
  return (
    <span data-project-mark aria-hidden className={cn(base, coloured ? 'text-white' : 'bg-muted text-muted-foreground')} style={coloured ? { backgroundColor: project.color } : undefined}>
      {children ?? (project ? markLetters(project.name) : null)}
    </span>
  )
}
