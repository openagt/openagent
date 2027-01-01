import { createContext, createElement, useMemo, type ReactNode } from 'react'
import type { CallDetail } from '../../../src/log/log-window.js'
import { projectSessions } from '../../parts/server.js'

// What a call printed: the page is sent a session's calls without it (`src/log/log-window.ts`), since it
// is most of a log's size and is shown only in a row someone opened. The opened row reads it here.

/** Reads what the call `id` of the session on the page printed. */
export type ReadCallDetail = (id: string) => Promise<CallDetail>

/** Given by the page of a session to the rows of its calls. Without it, a row shows what it was sent. */
export const CallDetails = createContext<ReadCallDetail | undefined>(undefined)

/** The reads of one session's calls, each made once for the page's stay on the session: a row opened again shows it at once. */
export function useCallDetails(projectId: string, sessionId: string): ReadCallDetail {
  return useMemo(() => {
    const read = new Map<string, Promise<CallDetail>>()
    return id => {
      let detail = read.get(id)
      if (!detail) {
        detail = projectSessions.callDetail(projectId, { sessionId, callId: id })
        read.set(id, detail)
        // One that failed is read again when asked again.
        detail.catch(() => read.delete(id))
      }
      return detail
    }
  }, [projectId, sessionId])
}

/** Gives the rows of the calls of one session, drawn inside it, the reads of what they hold back. */
export function CallDetailsOf({ projectId, sessionId, children }: { projectId: string; sessionId: string; children: ReactNode }) {
  return createElement(CallDetails.Provider, { value: useCallDetails(projectId, sessionId) }, children)
}
