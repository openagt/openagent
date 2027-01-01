import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { cn, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/ui/module'
import { projectSessions } from '../../parts/server.js'

// The ■ on one task of a working session, as Claude Code on the web has it on each row of its
// Background tasks: a command its agent left in the background, or a subagent. It stops that one
// task at once, nothing asked: the agent is told, and goes on. Pressed, it turns into a spinner
// until the row goes, which is when the agent's driver says the task ended.

/** The ■ of one task, by the id its driver said it by: grey, 24 square, its square the message box's Stop's, 11 with corners 3. */
export function StopTask({ projectId, sessionId, task, name, className }: { projectId: string; sessionId: string; task: string; name: string; className?: string }) {
  const [stopping, setStopping] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  // Another task in the same place is another press.
  useEffect(() => {
    setStopping(false)
    setRefused(null)
  }, [task])
  const press = async () => {
    setStopping(true)
    setRefused(null)
    const said = await projectSessions.stopTask(projectId, { sessionId, task }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    if (!said.ok) {
      setStopping(false)
      setRefused(said.error)
    }
  }
  const label = refused !== null ? `Could not stop ${name}: ${refused}` : stopping ? `Stopping ${name}` : `Stop ${name}`
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-disabled={stopping || undefined}
            onClick={event => {
              // A row that opens something holds the ■: its press is the ■'s alone.
              event.stopPropagation()
              if (!stopping) void press()
            }}
            className={cn(
              'focus-ring inline-grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground aria-disabled:pointer-events-none',
              refused !== null && 'text-danger',
              className,
            )}
          />
        }
      >
        {stopping ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <span aria-hidden className="size-[11px] rounded-[3px] bg-current" />}
      </TooltipTrigger>
      {/* Refused, why, whole: wrapped, never across the screen. */}
      <TooltipContent className="max-w-80 wrap-anywhere">{refused !== null ? label : stopping ? 'Stopping…' : 'Stop'}</TooltipContent>
    </Tooltip>
  )
}
