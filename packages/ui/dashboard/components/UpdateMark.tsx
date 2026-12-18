import { useState } from 'react'
import { ArrowUp, ChevronRight } from 'lucide-react'
import { openAgentWords, othersMark, shortId, updatesIn, useUpdateNotice, type UpdateMarkKind, type UpdateNotice } from '../lib/update-notice.js'
import { cn } from '../lib/utils.js'
import { inPlace } from '../lib/in-place.js'
import { settingsPath } from '../lib/route.js'
import { updateChanges, type UpdateChange } from '../rpc/update.js'
import { attentionKey } from './Attention.js'

// An update on the rail's Settings gear and on the Settings row it is in (Rom asked for the notice to
// leave the chat; D2, Suleiman's pick; `lib/update-notice.ts`): while it goes, a blue badge with an up
// arrow, bobbing gently; after, or while one is out, a still blue dot. The gear's hover says each.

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

/** The mark at the end of a Settings row, its words for a screen reader and the pointer. */
export function RowUpdateMark({ mark, words, title = words }: { mark: UpdateMarkKind | undefined; words: string; title?: string }) {
  return (
    <span className="ml-auto flex shrink-0 items-center" title={title}>
      <UpdateMark mark={mark} className="ring-0" />
      <span className="sr-only">{`: ${words}`}</span>
    </span>
  )
}

/** On the row of a module's Settings entry, the mark of the updates pressed there (Coding agent: an agent's newer version). */
export function EntryUpdateMark({ entry }: { entry: string }) {
  const updates = updatesIn(useUpdateNotice(), entry)
  if (updates.length === 0) return null
  return <RowUpdateMark mark={othersMark(updates)} words={updates.map(update => update.words).join(', ')} />
}

/**
 * The gear's hover while an update is to be said: OpenAgent's, what the sessions do or what changed;
 * under it each module's (a coding agent's newer version), which opens the Settings entry its press is in.
 */
export function UpdateTip({ notice, onSettings }: { notice: UpdateNotice; onSettings: (entry: string) => void }) {
  const { from, to } = notice.updated ?? {}
  const words = openAgentWords(notice)
  return (
    <div className="flex max-w-72 flex-col gap-2">
      {words !== undefined && (
        <div className="flex flex-col gap-0.5">
          <span>{words}</span>
          {notice.updating && <span className="text-sm font-normal text-muted-foreground">The sessions are paused and go on by themselves.</span>}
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

/** "What changed": the commits (or releases) the update brought, read once opened, each its name (`main~3`, else its short hash; or its version) and its title, which opens its pull request. */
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
          <p className="text-xs text-muted-foreground">What this update brought could not be read.</p>
        ) : (
          <ul aria-label="What changed" className="flex max-h-60 flex-col gap-1.5 overflow-y-auto text-xs">
            {commits.map(commit => (
              <li key={commit.id} className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 font-mono text-muted-foreground">{commit.name ?? shortId(commit.id)}</span>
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
