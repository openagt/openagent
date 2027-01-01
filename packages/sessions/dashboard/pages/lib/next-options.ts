import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { SessionOptions } from '../../../src/session-options.js'

// What a session's controls changed for its next message (a repo to copy in, its Context, its model, its account), by the
// session: its box sends them with that message, and its Context meter changes them too (#2598),
// so the pick made in one shows in the other. Dropped once a message took them. Kept for this page
// only: a pick nobody sent is gone on a reload, as the box's draft options always were.

const pending = new Map<string, SessionOptions>()
const listeners = new Set<() => void>()

const keyOf = (projectId: string, sessionId: string): string => `${projectId}/${sessionId}`

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * What a message goes with of the options its box holds: all of them, but the model and the effort
 * only when one of them changed, and the account only when it did. A session goes on with the
 * model, the effort (#3004) and the account (#3017) a message names, and a turn under way is ended
 * for them: sent as they were with a change of the Context, they would read as a pick, and end it
 * for nothing.
 */
export function sentOptions(next: SessionOptions, recorded: SessionOptions | undefined): SessionOptions {
  const slice = next['agent-driver']
  if (slice === undefined) return next
  const was = recorded?.['agent-driver']
  const { model, effort, account, ...rest } = slice
  const agent = model !== was?.model || effort !== was?.effort ? { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) } : {}
  return { ...next, 'agent-driver': { ...rest, ...agent, ...(account !== undefined && account !== was?.account ? { account } : {}) } }
}

/** A model, an effort and an account, as a session's options name them. */
interface Pick {
  model?: string
  effort?: string
  account?: string
}

/** Whether `now` says another model, effort or account than `was`. */
const movedFrom = (now: Pick, was: Pick): boolean => now.model !== was.model || now.effort !== was.effort || now.account !== was.account

/**
 * The model, the effort and the account a session's last message picked, its id (a message to a session at work), and the record's as it went;
 * for a message to an ended session, how many prompts its log had once the page saw the pick; and when the page saw the session read
 * the message.
 */
interface SentPick {
  id: string | undefined
  pick: Pick
  was: Pick
  prompts?: number
  readAt?: number
}

/**
 * How long a sent pick stays in view once its message was read, while the record does not say it: the record's read comes on its
 * own time after the log's. Past it, the session did not take the pick (a model its agent does not list, one smaller than the
 * conversation), and its log says why.
 */
export const READ_GRACE_MS = 5_000

// The model, the effort and the account a session's last message picked, by the session, shown as its record's until the record takes them: a
// message queued behind the turn is taken only once the turn ends, and the record says the old ones until then. A pick of the
// effort meanwhile, sent with the model the record said, took the queued pick back.
const sentPicks = new Map<string, SentPick>()

const pickOf = (options: SessionOptions | undefined): Pick => {
  const slice = options?.['agent-driver']
  return { ...(slice?.model !== undefined ? { model: slice.model } : {}), ...(slice?.effort !== undefined ? { effort: slice.effort } : {}), ...(slice?.account !== undefined ? { account: slice.account } : {}) }
}

function notify(): void {
  for (const listener of listeners) listener()
}

/** Keep the model, the effort and the account a message went with (`sent`, as {@link sentOptions} made it), if it went with any, until the record takes them. */
export function keepSentPick(projectId: string, sessionId: string, id: string | undefined, sent: SessionOptions, recorded: SessionOptions | undefined): void {
  const pick = pickOf(sent)
  if (pick.model === undefined && pick.effort === undefined && pick.account === undefined) return
  sentPicks.set(keyOf(projectId, sessionId), { id, pick, was: pickOf(recorded) })
  notify()
}

/** A message taken back before the session read it: the model, the effort and the account it picked are not the session's. */
export function dropSentPick(projectId: string, sessionId: string, id: string): void {
  const key = keyOf(projectId, sessionId)
  if (sentPicks.get(key)?.id !== id) return
  sentPicks.delete(key)
  notify()
}

/** Something that changes as a session's sent pick does: to look again at whether its message was read. */
export function useSentPick(projectId: string, sessionId: string): object | undefined {
  const key = keyOf(projectId, sessionId)
  return useSyncExternalStore(subscribe, () => sentPicks.get(key))
}

/**
 * The session read a message: the one a sent pick went with, by its id, or for a message to an ended session, a prompt begun since
 * the pick was seen. The session settles a pick before its agent reads the message: it took it, took less (an effort its model
 * does not take), or did not take it.
 */
export function sentPickRead(projectId: string, sessionId: string, read: (id: string) => boolean, prompts: number): void {
  const key = keyOf(projectId, sessionId)
  const sent = sentPicks.get(key)
  if (sent === undefined || sent.readAt !== undefined) return
  if (sent.id === undefined && sent.prompts === undefined) {
    sentPicks.set(key, { ...sent, prompts })
    return
  }
  if (sent.id !== undefined ? !read(sent.id) : prompts <= sent.prompts!) return
  sentPicks.set(key, { ...sent, readAt: Date.now() })
  notify()
}

/**
 * Whether the record took a sent pick: it says another model, effort or account than as the message went, and the one picked, at the
 * effort picked where one was (a model picked alone runs at a level its agent says, or none), on the account picked where one was.
 */
function taken(recorded: Pick, sent: SentPick): boolean {
  const { pick } = sent
  return movedFrom(recorded, sent.was) && recorded.model === (pick.model ?? recorded.model) && (pick.effort === undefined || recorded.effort === pick.effort) && (pick.account === undefined || recorded.account === pick.account)
}

/** A session's options as its box shows its record: the record's, with the model, the effort and the account its last message picked over them until the record took them. */
export function useRecordedOptions(projectId: string, sessionId: string, recorded: SessionOptions | undefined): SessionOptions | undefined {
  const key = keyOf(projectId, sessionId)
  const sent = useSyncExternalStore(subscribe, () => sentPicks.get(key))
  // Taken as it was picked; or, its message read, the record says another model, effort or account (the session took less of it, or passed over the account).
  const now = pickOf(recorded)
  const moved = sent !== undefined && movedFrom(now, sent.was)
  const done = sent !== undefined && (taken(now, sent) || (sent.readAt !== undefined && moved))
  useEffect(() => {
    if (!done || sentPicks.get(key) !== sent) return
    sentPicks.delete(key)
    notify()
  }, [done, key, sent])
  // Read, and the record still says what it did: the session did not take it, once the record has had its time.
  useEffect(() => {
    if (done || sent?.readAt === undefined) return
    const timer = setTimeout(
      () => {
        if (sentPicks.get(key) !== sent) return
        sentPicks.delete(key)
        notify()
      },
      Math.max(0, READ_GRACE_MS - (Date.now() - sent.readAt)),
    )
    return () => clearTimeout(timer)
  }, [done, key, sent])
  return useMemo(() => {
    if (sent === undefined || done) return recorded
    // A model and an effort go together, a model picked alone at its own level; an account goes alone.
    const slice = recorded?.['agent-driver'] ?? {}
    const { model: _model, effort: _effort, ...rest } = slice
    return { ...recorded, 'agent-driver': { ...(sent.pick.model !== undefined || sent.pick.effort !== undefined ? rest : slice), ...sent.pick } }
  }, [recorded, sent, done])
}

/** Set, or with `null` drop, what goes with the session's next message. */
export function setNextOptions(projectId: string, sessionId: string, options: SessionOptions | null): void {
  const key = keyOf(projectId, sessionId)
  if (options === null ? !pending.has(key) : pending.get(key) === options) return
  if (options === null) pending.delete(key)
  else pending.set(key, options)
  notify()
}

/** What goes with the session's next message, `null` while nothing was changed; and how to change it. */
export function useNextOptions(projectId: string, sessionId: string): [SessionOptions | null, (options: SessionOptions | null) => void] {
  const key = keyOf(projectId, sessionId)
  const next = useSyncExternalStore(subscribe, () => pending.get(key) ?? null)
  const set = useCallback((options: SessionOptions | null) => setNextOptions(projectId, sessionId, options), [projectId, sessionId])
  return [next, set]
}
