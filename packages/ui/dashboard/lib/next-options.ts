import { useCallback, useSyncExternalStore } from 'react'
import type { RunOptions } from '@openagt/hooks'

// What a session's controls changed for its next message (a repo to copy in, its Context), by the
// session: its box sends them with that message, and its Context meter changes them too (#2598),
// so the pick made in one shows in the other. Dropped once a message took them. Kept for this page
// only: a pick nobody sent is gone on a reload, as the box's draft options always were.

const pending = new Map<string, RunOptions>()
const listeners = new Set<() => void>()

const keyOf = (projectId: string, agentId: string): string => `${projectId}/${agentId}`

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Set, or with `null` drop, what goes with the session's next message. */
export function setNextOptions(projectId: string, agentId: string, options: RunOptions | null): void {
  const key = keyOf(projectId, agentId)
  if (options === null ? !pending.has(key) : pending.get(key) === options) return
  if (options === null) pending.delete(key)
  else pending.set(key, options)
  for (const listener of listeners) listener()
}

/** What goes with the session's next message, `null` while nothing was changed; and how to change it. */
export function useNextOptions(projectId: string, agentId: string): [RunOptions | null, (options: RunOptions | null) => void] {
  const key = keyOf(projectId, agentId)
  const next = useSyncExternalStore(subscribe, () => pending.get(key) ?? null)
  const set = useCallback((options: RunOptions | null) => setNextOptions(projectId, agentId, options), [projectId, agentId])
  return [next, set]
}
