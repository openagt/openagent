import { useEffect, useState } from 'react'
import { sessionsAgain, usePolled, type ReadState } from '@openagt/ui/module'
import type { SessionMeta } from '../../src/rows/row.js'
import { readAhead, useSessionsPace } from '@openagt/ui/module/sessions'
import { STARTING_AT_MOST_MS } from '../../src/browser.js'
import { readSessionLogAhead } from './session-log.js'
import { awaitingName } from './session-label.js'
import { projectSessions } from './server.js'
import { useNamesSessions } from './agents.js'

// The session whose page is shown, polled: its page reads how it stands here, live or as it ended.
// The shell reads no list of sessions: the lists are their module's.
//
// A session just started is read more often while it is set up: until its card names its branch and
// its name has come. Its card says each step as the runner makes it, and at one read every two
// seconds a step that took one second was never seen. Never for longer than `STARTING_AT_MOST_MS`.
const EVERY_MS = 2000
const STARTING_EVERY_MS = 400

const keyOf = (projectId: string, sessionId: string): string => `session:${projectId}:${sessionId}`

/** Read a session, and an ended one's log, before its page is opened: the page then shows them in its first frame. A working one's page reads no saved log. */
export function readSessionAhead(projectId: string, sessionId: string, ended: boolean): void {
  readAhead(keyOf(projectId, sessionId), () => projectSessions.session(projectId, { sessionId }))
  if (ended) readSessionLogAhead(projectId, sessionId)
}

/**
 * The session `sessionId` of `projectId`, read whole; none while it is not read, or is not there,
 * which `state` tells apart: `fresh` once a read has answered. While OpenAgent tells the page of
 * each change of the sessions it is read at each, and polled only as a safety (`sessions-changed.ts`).
 * `starting`: it was just started from this page.
 */
export function useSession(projectId: string | null, sessionId: string | null, starting = false): { session: SessionMeta | null; reload: () => void; state: ReadState } {
  const naming = useNamesSessions()
  const [settingUp, setSettingUp] = useState(starting)
  const pace = useSessionsPace(EVERY_MS)
  const { value: session, reload, state } = usePolled<SessionMeta | null>(
    projectId !== null && sessionId !== null ? () => projectSessions.session(projectId, { sessionId }) : null,
    null,
    settingUp ? STARTING_EVERY_MS : pace,
    [projectId, sessionId],
    projectId !== null && sessionId !== null ? { remember: keyOf(projectId, sessionId) } : undefined,
    sessionsAgain(projectId ?? undefined),
  )
  const waited = starting && (session === null || (session.status === 'running' && session.branch === undefined) || awaitingName(session, naming))
  useEffect(() => {
    setSettingUp(waited)
    if (!waited) return
    const stop = setTimeout(() => setSettingUp(false), STARTING_AT_MOST_MS)
    return () => clearTimeout(stop)
  }, [waited, sessionId])
  return { session, reload, state }
}
