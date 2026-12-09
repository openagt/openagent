import { useState } from 'react'
import { CircleArrowUp, LoaderCircle, RotateCw } from 'lucide-react'
import { restartEnded, restartSaid, restartTitle, type RestartStop } from '../lib/restart-stop.js'
import { updateCommits, type UpdateCommit } from '../rpc/update.js'
import { Hovered } from './ChatLines.js'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.js'

/**
 * Where OpenAgent stopped the session to start again, for an update or a restart alone: a slim card in
 * the chat, its icon on a small tile, what OpenAgent does or did, and under it in grey that the
 * session goes on by itself, or how long it stood paused before it did. While OpenAgent is away the
 * icon turns and a thin bar moves along the card's bottom. Who stopped it and when is the title's
 * hover, what the stop cut off the grey line's; an update's "What changed" lists the commits it brought.
 */
export function RestartCard({ stop, hover }: { stop: RestartStop; hover: string | undefined }) {
  const { from, to } = stop.commits
  const Icon = stop.wentOn ? (stop.updated ? CircleArrowUp : RotateCw) : LoaderCircle
  return (
    <div {...(stop.wentOn ? {} : { role: 'status' })} data-testid="restart-card" className="relative flex min-w-0 flex-1 items-center gap-3 overflow-hidden rounded-[12px] border border-border px-3 py-2.5 font-sans">
      <span className="grid size-[30px] shrink-0 place-items-center rounded-[9px] bg-muted text-muted-foreground">
        <Icon aria-hidden className={stop.wentOn ? 'size-4' : 'size-4 animate-spin'} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <Hovered hover={hover} className="min-w-0 truncate text-[13.5px] font-medium text-foreground">
          {restartTitle(stop)}
        </Hovered>
        <Hovered hover={restartEnded(stop)} className="min-w-0 text-[12.5px] text-muted-foreground">
          {restartSaid(stop)}
        </Hovered>
      </div>
      {stop.updated && from !== undefined && to !== undefined && <WhatChanged from={from} to={to} />}
      {!stop.wentOn && (
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
          <span className="restart-bar block h-full w-1/3 bg-muted-foreground/60" />
        </span>
      )}
    </div>
  )
}

/** "What changed": the commits the update brought, read once it is opened, each its short hash and its title, which opens its pull request. */
function WhatChanged({ from, to }: { from: string; to: string }) {
  // Undefined until read; null where OpenAgent is no checkout (an install from npm), or the read failed.
  const [commits, setCommits] = useState<UpdateCommit[] | null | undefined>(undefined)
  const read = (open: boolean): void => {
    if (open && commits === undefined) void updateCommits(from, to).then(setCommits, () => setCommits(null))
  }
  return (
    <Popover onOpenChange={read}>
      <PopoverTrigger className="shrink-0 rounded-md px-2 py-1 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground">What changed</PopoverTrigger>
      <PopoverContent align="end" className="w-[min(30rem,calc(100vw-2rem))]">
        {commits === undefined ? (
          <p className="text-xs text-muted-foreground">Reading the commits…</p>
        ) : commits === null || commits.length === 0 ? (
          <p className="text-xs text-muted-foreground">The commits of this update are not on this machine.</p>
        ) : (
          <ul aria-label="What changed" className="flex flex-col gap-1.5 text-xs">
            {commits.map(commit => (
              <li key={commit.hash} className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 font-mono text-muted-foreground">{commit.hash.slice(0, 7)}</span>
                {commit.pr ? (
                  <a href={commit.pr.url} target="_blank" rel="noreferrer" className="min-w-0 text-foreground hover:underline">
                    {commit.title}
                  </a>
                ) : (
                  <span className="min-w-0 text-foreground">{commit.title}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
