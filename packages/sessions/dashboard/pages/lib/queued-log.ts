import type { SessionEvent } from '../../../src/log/session-event.js'
import { attachmentsOf } from './attachments.js'

/** A message queued for after the turn, as the session's log says it: what its page shows over the box. */
export interface LoggedQueued {
  id: string
  text: string
  /** The images and files it goes with (`attachments.ts`). */
  attachments?: string[]
}

/**
 * The messages a session holds for its turn's end, by its log, oldest first; and every id the log
 * said queued at all, so a page tells the ones it queued itself and the log has not said yet.
 *
 * One is held from its `queued` line (said again whole when a line of its group joined it) until
 * it stops waiting: taken back or sent now (`unqueued`), read between two steps (`steered`), or
 * sent as a turn's prompt (`start`, by its words, as a session's prompts say no id). A leg's end keeps
 * them only when the session waits on its question or pauses for a restart: its next leg sends them.
 * Any other end ends them: a stopped session sends none, and one that ended done had sent them all.
 */
export function queuedInLog(events: readonly SessionEvent[]): { queued: LoggedQueued[]; said: ReadonlySet<string> } {
  const held = new Map<string, LoggedQueued>()
  const said = new Set<string>()
  for (const e of events) {
    if (e.kind === 'end') {
      if (!e.waiting && !e.paused) held.clear()
      continue
    }
    if (e.kind !== 'driver') continue
    const event = e.event
    if (event.type === 'queued') {
      said.add(event.id)
      held.set(event.id, { id: event.id, text: event.text, ...(attachmentsOf(event) !== undefined ? { attachments: attachmentsOf(event)! } : {}) })
    } else if (event.type === 'unqueued') {
      said.add(event.id)
      held.delete(event.id)
    } else if (event.type === 'steered' && event.id !== undefined) {
      held.delete(event.id)
    } else if (event.type === 'start') {
      const sent = [...held.values()].find(one => one.text === event.prompt)
      if (sent !== undefined) held.delete(sent.id)
    }
  }
  return { queued: [...held.values()], said }
}
