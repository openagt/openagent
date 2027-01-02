import { useState } from 'react'
import { ArrowUp, CheckCircle2, ChevronRight } from 'lucide-react'
import { noticeMark, noticeWords, openAgentWords, updatesOut, useUpdateNotice, type UpdateMarkKind, type UpdateNotice } from '../lib/update-notice.js'
import { cn } from '../lib/utils.js'
import { inPlace } from '../lib/in-place.js'
import { settingsPath } from '../lib/route.js'
import { updateChanges, type UpdateChange } from '../rpc/update.js'
import { attentionKey } from './Attention.js'
import { Commit } from './Commit.js'
import { CountBubble } from './ui/count-bubble.js'

// An update on the rail's Settings gear (Rom asked for the notice to leave the chat; D2, Suleiman's
// pick; `lib/update-notice.ts`): while it goes, a blue badge with an up arrow, bobbing gently; after,
// or while one is out, a still blue dot. The gear's hover says each. Settings' Updates row (#2755)
// has the same badge while one goes, else how many are out, in orange, or a green check once
// everything is up to date, each after the version that runs.

/** The badge or the dot, at `className`'s place; nothing with no mark. */
export function UpdateMark({ mark, className }: { mark: UpdateMarkKind | undefined; className?: string }) {
  if (mark === 'updating')
    return (
      <span aria-hidden data-update-mark="updating" className={cn('update-bob grid size-4 place-items-center rounded-full bg-info text-background ring-2 ring-sidebar', className)}>
        <ArrowUp className="size-3" strokeWidth={3} />
      </span>
    )
  if (mark === 'updated') return <span aria-hidden data-update-mark="updated" className={cn('size-2 rounded-full bg-info ring-2 ring-sidebar', className)} />
  return null
}

/**
 * The end of Settings' Updates row: the version OpenAgent runs, then the badge while an update goes,
 * the count of those out, or the check once everything is known to be up to date; no mark while that
 * is not known. In a narrow list the version is cut, never the mark after it.
 */
export function UpdateRowStatus() {
  const notice = useUpdateNotice()
  const { version, upToDate } = notice
  const updating = noticeMark(notice) === 'updating'
  const count = updating ? 0 : updatesOut(notice)
  const words = noticeWords(notice)
  const stands = updating ? words : count > 0 ? `${count} ${count === 1 ? 'update' : 'updates'} out` : upToDate ? 'up to date' : undefined
  const said = [version, stands].filter(each => each !== undefined)
  if (said.length === 0) return null
  const title = notice.updating ? [`${openAgentWords(notice)}: sessions keep working meanwhile`, ...notice.others.map(other => other.words)].join('. ') : (words ?? (upToDate ? 'Everything is up to date' : undefined))
  return (
    <span className="ml-auto flex min-w-0 items-center gap-2" title={title}>
      {version !== undefined && (
        <span aria-hidden className="truncate text-xs text-muted-foreground tabular-nums">
          {version}
        </span>
      )}
      {updating ? <UpdateMark mark="updating" className="shrink-0 ring-0" /> : count > 0 ? <CountBubble count={count} /> : upToDate && <CheckCircle2 aria-hidden data-up-to-date className="size-4 shrink-0 text-success" />}
      <span className="sr-only">{`: ${said.join(', ')}`}</span>
    </span>
  )
}

/**
 * The gear's hover while an update is to be said: OpenAgent's, what the sessions do or what changed;
 * under it each module's (an agent provider's newer version), which opens the Settings entry its press is in.
 */
export function UpdateTip({ notice, onSettings }: { notice: UpdateNotice; onSettings: (entry: string) => void }) {
  const { from, to } = notice.updated ?? {}
  const words = openAgentWords(notice)
  return (
    <div className="flex max-w-72 flex-col gap-2">
      {words !== undefined && (
        <div className="flex flex-col gap-0.5">
          <span>{words}</span>
          {notice.updating && <span className="text-sm font-normal text-muted-foreground">Sessions keep working meanwhile.</span>}
          {from !== undefined && to !== undefined && <WhatChanged from={from} to={to} />}
        </div>
      )}
      {notice.others.map(other => {
        const entry = other.fix !== undefined && 'settings' in other.fix ? other.fix.settings : undefined
        const said = (
          <>
            <span className="min-w-0 flex-1">{other.words}</span>
            {entry !== undefined && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
          </>
        )
        return entry !== undefined ? (
          <a key={attentionKey(other)} href={settingsPath(entry)} onClick={inPlace(() => onSettings(entry))} className="-mx-1 flex items-center gap-1 rounded-md px-1 text-left hover:bg-foreground/6">
            {said}
          </a>
        ) : (
          <span key={attentionKey(other)} className="flex items-center gap-1">
            {said}
          </span>
        )
      })}
    </div>
  )
}

/** "What changed": the commits (or releases) the update brought, read once opened, each its commit (`b81c07d (main~1)`) or version, and its title, which opens its pull request. */
export function WhatChanged({ from, to }: { from: string; to: string }) {
  // Undefined until read; null where OpenAgent has nothing to update, or the read failed.
  const [commits, setCommits] = useState<UpdateChange[] | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const toggle = (): void => {
    if (!open && commits === undefined) void updateChanges(from, to).then(setCommits, () => setCommits(null))
    setOpen(!open)
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5 font-normal">
      <button type="button" aria-expanded={open} onClick={toggle} className="self-start rounded-md text-xs text-muted-foreground hover:text-foreground">
        What changed
      </button>
      {open &&
        (commits === undefined ? (
          <p className="text-xs text-muted-foreground">Reading what changed…</p>
        ) : commits === null || commits.length === 0 ? (
          <p className="text-xs text-muted-foreground">Could not read what changed.</p>
        ) : (
          <ul aria-label="What changed" className="flex max-h-60 flex-col gap-1.5 overflow-y-auto text-xs">
            {commits.map(commit => (
              <li key={commit.id} className="flex min-w-0 items-baseline gap-2">
                <Commit id={commit.id} url={commit.commitUrl} name={commit.name} className="w-16 shrink-0 text-muted-foreground" />
                {commit.url ? (
                  <a href={commit.url} target="_blank" rel="noreferrer" className="min-w-0 text-foreground hover:underline">
                    {commit.title ?? commit.id}
                  </a>
                ) : (
                  <span className="min-w-0 text-foreground">{commit.title ?? commit.id}</span>
                )}
              </li>
            ))}
          </ul>
        ))}
    </div>
  )
}
