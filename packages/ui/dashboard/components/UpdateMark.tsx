import { useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { noticeWords, type UpdateNotice } from '../lib/update-notice.js'
import { cn } from '../lib/utils.js'
import { updateCommits, type UpdateCommit } from '../rpc/update.js'

// An update of OpenAgent on the rail's Settings gear and Settings' Updates row (Rom's pick D2,
// `lib/update-notice.ts`): while it starts again into the update, a blue badge with an up arrow,
// bobbing gently; after, a still blue dot. The gear's hover says what it is, and after, what changed.

/** The badge or the dot, at `className`'s place; nothing while no update is to be said. */
export function UpdateMark({ notice, className }: { notice: UpdateNotice; className?: string }) {
  if (notice.updating)
    return (
      <span aria-hidden data-update-mark="updating" className={cn('update-bob grid size-4 place-items-center rounded-full bg-info text-background ring-2 ring-sidebar', className)}>
        <ArrowUp className="size-3" strokeWidth={3} />
      </span>
    )
  if (notice.updated) return <span aria-hidden data-update-mark="updated" className={cn('size-2 rounded-full bg-info ring-2 ring-sidebar', className)} />
  return null
}

/** The gear's hover while an update is to be said: what it is, and under it what the sessions do, or what changed. */
export function UpdateTip({ notice }: { notice: UpdateNotice }) {
  const { from, to } = notice.updated ?? {}
  return (
    <div className="flex max-w-72 flex-col gap-0.5">
      <span>{noticeWords(notice)}</span>
      {notice.updating && <span className="text-sm font-normal text-muted-foreground">The sessions are paused and go on by themselves.</span>}
      {from !== undefined && to !== undefined && <WhatChanged from={from} to={to} />}
    </div>
  )
}

/** "What changed": the commits the update brought, read once opened, each its short hash and its title, which opens its pull request. */
export function WhatChanged({ from, to }: { from: string; to: string }) {
  // Undefined until read; null where OpenAgent is no checkout (an install from npm), or the read failed.
  const [commits, setCommits] = useState<UpdateCommit[] | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const toggle = (): void => {
    if (!open && commits === undefined) void updateCommits(from, to).then(setCommits, () => setCommits(null))
    setOpen(!open)
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5 font-normal">
      <button type="button" aria-expanded={open} onClick={toggle} className="self-start rounded-md text-xs text-muted-foreground hover:text-foreground">
        What changed
      </button>
      {open &&
        (commits === undefined ? (
          <p className="text-xs text-muted-foreground">Reading the commits…</p>
        ) : commits === null || commits.length === 0 ? (
          <p className="text-xs text-muted-foreground">The commits of this update are not on this machine.</p>
        ) : (
          <ul aria-label="What changed" className="flex max-h-60 flex-col gap-1.5 overflow-y-auto text-xs">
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
        ))}
    </div>
  )
}
