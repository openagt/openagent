import type { ComponentType, ReactNode } from 'react'
import type { PullRequestState } from '@openagt/hooks'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { HoverCard, HoverCardContent, HoverCardTrigger } from './ui/hover-card.js'

// The parts and rows of a session's Activity panel (ActivityPanel), which the modules draw theirs with too.

/** One part of the panel: its name, over its rows. */
export function ActivityPart({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section aria-label={name} className="flex flex-col border-border not-first:border-t not-first:pt-4">
      <h3 className="mb-1.5 flex h-5 items-center text-xs font-medium">{name}</h3>
      {children}
    </section>
  )
}

/**
 * A row of the Environment, as Claude Code's: its icon, what it names, and at its end what it
 * offers. Its hover lights it and says what the row is: in a few words, a tooltip (`title`); the
 * whole of what the row cuts (a command, a comment: {@link HoverDetails}), a card beside the
 * row (`details`), its top on the row's, on the panel's side toward the chat.
 */
export function EnvironmentRow({ icon: Icon, title, details, end, children }: { icon: ComponentType<{ className?: string }>; title?: ReactNode; details?: ReactNode; end?: ReactNode; children: ReactNode }) {
  const row = (
    <div className="-mx-1.5 flex h-8 min-w-0 items-center gap-3 rounded-md px-1.5 text-sm hover:bg-accent">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {end}
    </div>
  )
  if (details !== undefined)
    return (
      <HoverCard>
        <HoverCardTrigger render={row} />
        <HoverCardContent look="card" side="left" align="start" sideOffset={12}>
          {details}
        </HoverCardContent>
      </HoverCard>
    )
  if (title === undefined) return row
  return (
    <Tooltip>
      <TooltipTrigger render={row} />
      <TooltipContent className="max-w-80 wrap-anywhere whitespace-pre-line">{title}</TooltipContent>
    </Tooltip>
  )
}

/** A repository's address as Claude Code names a repo: its path without the host (`me/shop`). */
export function repoPath(address: string): string {
  const at = address.indexOf('/')
  return at < 0 ? address : address.slice(at + 1)
}

/** The pull request's mark's colour, by how it stands: open as Claude Code's green, merged purple, closed red; a draft, or one not read yet, grey. */
export const prTone = (state: PullRequestState | undefined): string => (state === 'merged' ? 'text-merged' : state === 'closed' ? 'text-danger' : state === 'open' ? 'text-success' : 'text-muted-foreground')

