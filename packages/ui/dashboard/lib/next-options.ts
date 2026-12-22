import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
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

/** A model and an effort, as a session's options name them. */
interface Pick {
  model?: string
  effort?: string
}

/** The model and the effort a session's last message picked, its id (a message to a session at work), and the record's as it went. */
interface SentPick {
  id: string | undefined
  pick: Pick
  was: Pick
}

// The model and the effort a session's last message picked, by the session, shown as its record's until the record takes them: a
// message queued behind the turn is taken only once the turn ends, and the record says the old ones until then. A pick of the
// effort meanwhile, sent with the model the record said, took the queued pick back.
const sentPicks = new Map<string, SentPick>()

const pickOf = (options: RunOptions | undefined): Pick => {
  const slice = options?.['agent-driver']
  return { ...(slice?.model !== undefined ? { model: slice.model } : {}), ...(slice?.effort !== undefined ? { effort: slice.effort } : {}) }
}

function notify(): void {
  for (const listener of listeners) listener()
}

/** Keep the model and the effort a message went with (`sent`, as {@link sentOptions} made it), if it went with either, until the record takes them. */
export function keepSentPick(projectId: string, agentId: string, id: string | undefined, sent: RunOptions, recorded: RunOptions | undefined): void {
  const pick = pickOf(sent)
  if (pick.model === undefined && pick.effort === undefined) return
  sentPicks.set(keyOf(projectId, agentId), { id, pick, was: pickOf(recorded) })
  notify()
}

/** A message taken back before the session read it: the model and the effort it picked are not the session's. */
export function dropSentPick(projectId: string, agentId: string, id: string): void {
  const key = keyOf(projectId, agentId)
  if (sentPicks.get(key)?.id !== id) return
  sentPicks.delete(key)
  notify()
}

/**
 * Whether the record took a sent pick: it says another model or effort than as the message went, and the one picked, at the effort
 * picked where one was (a model picked alone runs at a level its agent says, or none).
 */
function taken(recorded: Pick, sent: SentPick): boolean {
  const moved = recorded.model !== sent.was.model || recorded.effort !== sent.was.effort
  return moved && recorded.model === (sent.pick.model ?? recorded.model) && (sent.pick.effort === undefined || recorded.effort === sent.pick.effort)
}

/** A session's options as its box shows its record: the record's, with the model and the effort its last message picked over them until the record took them. */
export function useRecordedOptions(projectId: string, agentId: string, recorded: RunOptions | undefined): RunOptions | undefined {
  const key = keyOf(projectId, agentId)
  const sent = useSyncExternalStore(subscribe, () => sentPicks.get(key))
  const done = sent !== undefined && taken(pickOf(recorded), sent)
  useEffect(() => {
    if (!done || sentPicks.get(key) !== sent) return
    sentPicks.delete(key)
    notify()
  }, [done, key, sent])
  return useMemo(() => {
    if (sent === undefined || done) return recorded
    const { model: _model, effort: _effort, ...rest } = recorded?.['agent-driver'] ?? {}
    return { ...recorded, 'agent-driver': { ...rest, ...sent.pick } }
  }, [recorded, sent, done])
}

/** Set, or with `null` drop, what goes with the session's next message. */
export function setNextOptions(projectId: string, agentId: string, options: RunOptions | null): void {
  const key = keyOf(projectId, agentId)
  if (options === null ? !pending.has(key) : pending.get(key) === options) return
  if (options === null) pending.delete(key)
  else pending.set(key, options)
  notify()
}

/** What goes with the session's next message, `null` while nothing was changed; and how to change it. */
export function useNextOptions(projectId: string, agentId: string): [RunOptions | null, (options: RunOptions | null) => void] {
  const key = keyOf(projectId, agentId)
  const next = useSyncExternalStore(subscribe, () => pending.get(key) ?? null)
  const set = useCallback((options: RunOptions | null) => setNextOptions(projectId, agentId, options), [projectId, agentId])
  return [next, set]
}
