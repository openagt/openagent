import { createContext, useContext } from 'react'
import { waitingKey, type ProjectionRead } from '../../src/client.js'
import type { Waiting } from '../../src/index.js'
import type { ReadState } from './use-async.js'

// What waits on the person, read once by the shell for every part that shows it: the sidebar's
// "Waiting on human", the tab's title, and a module's part of it (`ui-card-waiting`'s
// card on the Overview, `notifications-browser`'s notifier). A part reads the shell's read here, never one
// of its own.

/** What waits on the person, as the shell read it: the picked project's items only when one is picked, newest first, and what is known of them. */
export interface WaitingRead {
  items: readonly Waiting[]
  /** Until they are read, by this visit or an earlier one, a part says no count; while they are only an earlier visit's, it is faded. */
  state: ReadState
  /**
   * Every project's items whichever one is picked, and the projects the read reached whole (#1625):
   * what a part that tells of what is new compares, which must not take a project it could not read
   * for one with nothing waiting.
   */
  all: ProjectionRead<Waiting>
}

export const WaitingContext = createContext<WaitingRead>({ items: [], state: 'unknown', all: { items: [], whole: [] } })

/** What waits on the person, for a part that shows it. */
export function useWaiting(): WaitingRead {
  return useContext(WaitingContext)
}

/** The state of work an item puts its session in: its work to commit, push or merge, else an answer. */
export const needState = (need: Pick<Waiting, 'mark'>): 'waiting' | 'unlanded' => (need.mark === undefined || need.mark === 'question' ? 'waiting' : 'unlanded')

/** `read` less what waits on the sessions `gone` names, by their ids: sessions deleted here, which a later read no longer lists. */
export function withoutSessions(read: ProjectionRead<Waiting>, gone: ReadonlySet<string>): ProjectionRead<Waiting> {
  if (gone.size === 0 || !read.items.some(item => item.session !== undefined && gone.has(item.session))) return read
  return { ...read, items: read.items.filter(item => item.session === undefined || !gone.has(item.session)) }
}

/** What waits on session `session` in `read`, by the items' keys ({@link waitingKey}). */
export function waitingOn(read: ProjectionRead<Waiting>, session: string): string[] {
  return read.items.flatMap(item => (item.session === session ? [waitingKey(item)] : []))
}

/**
 * `read` less the items `over` names, by their keys: what waited on the sessions a message or an
 * answer sent from here goes on with, which a read lists until each session has gone on, seconds later.
 */
export function withoutItems(read: ProjectionRead<Waiting>, over: ReadonlySet<string>): ProjectionRead<Waiting> {
  if (over.size === 0 || !read.items.some(item => over.has(waitingKey(item)))) return read
  return { ...read, items: read.items.filter(item => !over.has(waitingKey(item))) }
}

/** Of the items `over` names, the ones `read` still lists: one a read no longer lists is over, and is listed again when its session waits on it again. */
export function stillListed(over: ReadonlySet<string>, read: ProjectionRead<Waiting>): ReadonlySet<string> {
  const listed = new Set(read.items.map(waitingKey))
  return [...over].every(key => listed.has(key)) ? over : new Set([...over].filter(key => listed.has(key)))
}
