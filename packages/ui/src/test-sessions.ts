import type { RunFeedEvent, RunRef, RunSummary } from '@openagt/hooks'
import type { Sessions } from './sessions.js'

/** Sessions that live in memory: a test adds each, and emits its events. What a press says to one, or writes about it, goes nowhere. */
export interface FakeSessions extends Sessions {
  /** A session at work, in `project` or in none. */
  add(id: string, project?: string): void
  /** A session's next event: its streams get it. */
  emit(id: string, event: RunFeedEvent): void
}

export function fakeSessions(): FakeSessions {
  const sessions = new Map<string, { summary: RunSummary; events: RunFeedEvent[]; waiting: Set<() => void> }>()
  const sessionOf = (id: string) => {
    const session = sessions.get(id)
    if (!session) throw new Error(`No session ${id} here`)
    return session
  }
  return {
    steer: async () => {},
    note: async () => {},
    record: async () => {},
    list: async (project, wanted = {}) => [...sessions.values()].map(session => session.summary).filter(({ id, project: of }) => of === project?.id && (!wanted.ids || wanted.ids.includes(id))),
    async *events({ id }: RunRef, signal: AbortSignal) {
      const session = sessionOf(id)
      let read = 0
      while (!signal.aborted) {
        while (read < session.events.length) yield session.events[read++]!
        await new Promise<void>(resolve => {
          session.waiting.add(resolve)
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
    },
    kept: async () => undefined,
    add: (id, project) => void sessions.set(id, { summary: { id, status: 'working', startedAt: new Date().toISOString(), prompt: 'p', ...(project !== undefined ? { project } : {}) }, events: [], waiting: new Set() }),
    emit(id, event) {
      const session = sessionOf(id)
      session.events.push(event)
      for (const resolve of session.waiting) resolve()
      session.waiting.clear()
    },
  }
}
