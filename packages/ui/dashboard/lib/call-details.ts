import { createContext, createElement, useMemo, type ReactNode } from 'react'
import type { CallDetail } from '../../src/client.js'
import { onCallDetail } from '../rpc/reads.js'

// What a call was given, whole, and what it printed: the page is sent a run's calls without them
// (`src/log-window.ts`), since they are most of a log's size and are shown only in a row someone
// opened. The opened row reads them here.

/**
 * Reads what the call `id` of the run on the page was given and printed. `answered`: the call's
 * output has come, so an answer read before it had is not the one to give.
 */
export type ReadCallDetail = (id: string, answered: boolean) => Promise<CallDetail>

/** Given by the page of a run to the rows of its calls. Without it, a row shows what it was sent. */
export const CallDetails = createContext<ReadCallDetail | undefined>(undefined)

/** The reads of one run's calls, each made once for the page's stay on the run: a row opened again shows it at once. */
export function useCallDetails(projectId: string, agentId: string): ReadCallDetail {
  return useMemo(() => {
    const read = new Map<string, Promise<CallDetail>>()
    return (id, answered) => {
      const key = `${answered ? 'answered' : 'going'}:${id}`
      let detail = read.get(key)
      if (!detail) {
        detail = onCallDetail(projectId, agentId, id)
        read.set(key, detail)
        // One that failed is read again when asked again.
        detail.catch(() => read.delete(key))
      }
      return detail
    }
  }, [projectId, agentId])
}

/** Gives the rows of the calls of one run, drawn inside it, the reads of what they hold back. */
export function CallDetailsOf({ projectId, agentId, children }: { projectId: string; agentId: string; children: ReactNode }) {
  return createElement(CallDetails.Provider, { value: useCallDetails(projectId, agentId) }, children)
}
