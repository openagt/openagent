import { useEffect, useState } from 'react'
import { DiffStat, useModuleHost } from '@openagt/ui/module'
import type { UiSessionProps } from '@openagt/sessions/parts'
import type { FileChange } from '../src/diff.js'
import { readCounts } from './reads.js'

// What a working session has changed so far, on its page (#817): a count in the bar above the message
// box. Which files changed, and their diffs, are in the Changes pane.
//
// Read from the session's own checkout, not from the agent's tool calls: a tool's name reaches the
// dashboard but not its arguments, and git is both the honest source (the outcome, not the intent)
// and the one that works for every coding agent. Read only while the session works: once it has ended,
// the dashboard's handoff says what its branch holds, and until that is read the count stays as the
// session left it (#1030) rather than blanking.

/**
 * The changes each session was last read to have, by its project and id: going back to a session shows its
 * count at once, while it is read again, and not a moment after the rest of its page. Capped: the
 * session left longest ago goes first.
 */
const lastCounts = new Map<string, FileChange[]>()
const LAST_COUNTS_MAX = 100

function keepCounts(session: string, changes: FileChange[]): void {
  lastCounts.delete(session)
  lastCounts.set(session, changes)
  if (lastCounts.size > LAST_COUNTS_MAX) lastCounts.delete(lastCounts.keys().next().value!)
}

/** Forget the counts the sessions were last read to have (for tests). */
export function forgetLastCounts(): void {
  lastCounts.clear()
}

/** How many files the working session has touched, and how many lines, in the bar above the message box (#1023). */
export function ChangesSummary({ projectId, sessionId, working }: UiSessionProps) {
  const host = useModuleHost()
  // The changes last read, with the session they are of: the page swaps sessions without a remount, and
  // one session's count must never show as the next one's. Until this session's are read, what it was last
  // read to have.
  const session = `${projectId}\0${sessionId}`
  const [read, setRead] = useState<{ session: string; changes: FileChange[] } | null>(null)
  const changes = read?.session === session ? read.changes : (lastCounts.get(session) ?? [])
  // Read every 8 seconds while the session works, and never after: a session with no checkout left has
  // nothing to read, and the count it ended with stays until the handoff takes over.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => setTick(t => t + 1), 8_000)
    return () => clearInterval(timer)
  }, [working])
  useEffect(() => {
    if (!working) return
    let live = true
    readCounts(host, projectId, sessionId).then(
      next => {
        if (!live) return
        keepCounts(session, next)
        setRead({ session, changes: next })
      },
      () => {}, // a failed read keeps the last count; the next tick usually succeeds
    )
    return () => void (live = false)
    // `host` is the same services every render; the read is keyed by the session and the tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, sessionId, working, tick])

  if (changes.length === 0) return null
  const added = changes.reduce((sum, c) => sum + c.added, 0)
  const removed = changes.reduce((sum, c) => sum + c.removed, 0)
  return (
    <span className="flex items-center gap-x-2 text-muted-foreground">
      <span>
        {changes.length} {changes.length === 1 ? 'file' : 'files'}
      </span>
      <DiffStat added={added} removed={removed} className="text-xs" />
    </span>
  )
}
