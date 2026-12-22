import { useCallback, useSyncExternalStore } from 'react'
import type { RunOptions } from '@openagt/hooks'

// What a session's controls changed for its next message (a repo to copy in, its Context, its model), by the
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

/**
 * What a message goes with of the options its box holds: all of them, but the model and the effort
 * only when one of them changed. A session goes on with the model and the effort a message names
 * (#3004), and a turn under way is ended for them: sent as they were with a change of the Context,
 * they would read as a pick, and end it for nothing.
 */
export function sentOptions(next: RunOptions, recorded: RunOptions | undefined): RunOptions {
  const slice = next['agent-driver']
  const was = recorded?.['agent-driver']
  if (slice === undefined || slice.model !== was?.model || slice.effort !== was?.effort) return next
  const { model: _model, effort: _effort, ...rest } = slice
  return { ...next, 'agent-driver': rest }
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
