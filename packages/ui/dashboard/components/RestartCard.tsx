import { LoaderCircle, RotateCw } from 'lucide-react'
import { restartEnded, restartSaid, restartTitle, type RestartStop } from '../lib/restart-stop.js'
import { Hovered } from './ChatLines.js'

/**
 * Where OpenAgent stopped the session to restart: a slim card in the chat, its icon on a small tile,
 * what OpenAgent does or did, and under it in grey that the session goes on by itself, or how long it
 * stood paused before it did. While OpenAgent is away the
 * icon turns and a thin bar moves along the card's bottom. Who stopped it and when is the title's
 * hover, what the stop cut off the grey line's. An update's stop has no card: the rail's Settings gear says it.
 */
export function RestartCard({ stop, hover }: { stop: RestartStop; hover: string | undefined }) {
  const Icon = stop.wentOn ? RotateCw : LoaderCircle
  return (
    <div {...(stop.wentOn ? {} : { role: 'status' })} data-testid="restart-card" className="relative flex min-w-0 flex-1 items-center gap-3 overflow-hidden rounded-lg border border-border px-3 py-2 font-sans">
      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
        <Icon aria-hidden className={stop.wentOn ? 'size-4' : 'size-4 animate-spin'} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <Hovered hover={hover} className="min-w-0 truncate text-sm font-medium text-foreground">
          {restartTitle(stop)}
        </Hovered>
        <Hovered hover={restartEnded(stop)} className="min-w-0 text-xs text-muted-foreground">
          {restartSaid(stop)}
        </Hovered>
      </div>
      {!stop.wentOn && (
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
          <span className="restart-bar block h-full w-1/3 bg-muted-foreground/60" />
        </span>
      )}
    </div>
  )
}
