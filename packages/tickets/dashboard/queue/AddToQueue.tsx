import { useEffect, useState, type ReactNode } from 'react'
import { Check, ListPlus, Loader2 } from 'lucide-react'
import { CodeWords, Button, Tooltip, TooltipContent, TooltipTrigger, cn, useModuleHost, useOpenAgentDown, usePolled, type ButtonProps, type UiActionResult } from '@openagt/ui/module'
import type { TicketAsLink } from '../../src/module.js'
import { queueLinks, queuedLinks } from './add-to-queue.js'

/** What "Add to queue" adds in one project: tickets, or the asks for their plans, as links. */
export interface ProjectLinks {
  projectId: string
  links: TicketAsLink[]
}

/** How some links stand with the queue. */
export interface QueueStand {
  /** Every one is on it already. */
  done: boolean
  /** How many are not on it yet: what a press adds. */
  left: number
  /** How many there are, on it or not. */
  total: number
}

/** No project's queue read yet. */
const NOTHING_QUEUED: Record<string, (link: TicketAsLink) => boolean> = {}

/**
 * How `targets` stand with their projects' queues, read again every ten seconds, and what adds them:
 * one project at a time, in the order given, until one fails.
 */
export function useAddToQueue(targets: readonly ProjectLinks[]): QueueStand & { add: () => Promise<UiActionResult> } {
  const host = useModuleHost()
  const groups = targets.filter(group => group.links.length > 0)
  const projects = groups.map(group => group.projectId)
  // One read per project, shared by every press about it.
  const { value: queued } = usePolled<Record<string, (link: TicketAsLink) => boolean>>(
    projects.length === 0
      ? null
      : async () => {
          const read = await Promise.all(projects.map(async projectId => [projectId, await queuedLinks(host, projectId).catch(() => undefined)] as const))
          return Object.fromEntries(read.flatMap(([projectId, isQueued]) => (isQueued ? [[projectId, isQueued]] : [])))
        },
    NOTHING_QUEUED,
    10_000,
    [projects.join('\n')],
    { remember: `queued-links:${projects.join('\n')}` },
  )
  const left = groups.reduce((sum, { projectId, links }) => sum + links.filter(link => !(queued[projectId]?.(link) ?? false)).length, 0)
  const total = groups.reduce((sum, { links }) => sum + links.length, 0)
  const add = async (): Promise<UiActionResult> => {
    try {
      for (const group of groups) {
        const result = await queueLinks(host, group)
        if (!result.ok) return result
      }
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }
  return { done: groups.length > 0 && left === 0, left, total, add }
}

/** The press that puts tickets, or the asks for their plans, on the queue; done, it rests as "Queued". */
export function AddToQueue({
  targets,
  resetKey,
  label = done => (done ? 'Queued' : 'Add to queue'),
  tooltip,
  disabled = false,
  iconWhenNarrow = false,
  onDone,
}: {
  targets: readonly ProjectLinks[]
  /** A done press rests until this changes: the identity of the set it acted on. */
  resetKey: string
  /** The press's text, done or not. */
  label?: (done: boolean, stand: QueueStand) => string
  tooltip?: ReactNode
  disabled?: boolean
  /** In a narrow `@container` the press is its icon alone, its words said to a screen reader; give it a `tooltip`. */
  iconWhenNarrow?: boolean
  /** The press put every link on the queue. */
  onDone?: () => void
}) {
  const { add, ...stand } = useAddToQueue(targets)
  const down = useOpenAgentDown()
  const [running, setRunning] = useState(false)
  const [added, setAdded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A change of the set arms a rested press again: it is a new set to act on.
  useEffect(() => {
    setAdded(false)
    setError(null)
  }, [resetKey])

  const run = async () => {
    setRunning(true)
    setError(null)
    const result = await add()
    setRunning(false)
    if (!result.ok) return setError(result.error)
    setAdded(true)
    onDone?.()
  }

  const rested = added || stand.done
  const Icon = rested ? Check : running ? Loader2 : ListPlus
  const content = (
    <>
      <Icon className={!rested && running ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} aria-hidden />
      <span className={cn('max-md:min-w-0 max-md:truncate', iconWhenNarrow && '@max-md:sr-only')}>{!rested && running ? 'Adding…' : label(rested, stand)}</span>
    </>
  )
  // Working or done, it keeps the focus it was pressed with: a disabled press would drop it to the page.
  const held = running || rested
  const props: ButtonProps = {
    variant: 'secondary',
    size: 'sm',
    // On a phone the button gives up width, and its words are cut with an ellipsis.
    className: 'gap-1.5 md:shrink-0 max-md:min-w-0 aria-disabled:pointer-events-none aria-disabled:opacity-50',
    disabled: disabled || down,
    'aria-disabled': held || undefined,
    onClick: () => void (held || run()),
  }
  return (
    <>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger render={<Button {...props} />}>{content}</TooltipTrigger>
          <TooltipContent>{tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        <Button {...props}>{content}</Button>
      )}
      {error !== null && (
        <p role="alert" className="basis-full text-xs text-danger">
          <CodeWords text={error} />
        </p>
      )}
    </>
  )
}
