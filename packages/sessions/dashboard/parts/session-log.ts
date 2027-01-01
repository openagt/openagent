import { readAhead } from '@openagt/ui/module/sessions'
import { projectSessions } from './server.js'

// An ended agent's saved log, as the agent's page remembers it between visits.

/** The key the log is remembered under. */
export function sessionLogKey(projectId: string, sessionId: string): string {
  return `agent-log:${projectId}:${sessionId}`
}

/**
 * Read an ended agent's log as the pointer reaches its row, before the click: the page then opens
 * with the chat drawn, where it was blank for the frames the read took.
 */
export function readSessionLogAhead(projectId: string, sessionId: string): void {
  readAhead(sessionLogKey(projectId, sessionId), () => projectSessions.log(projectId, { sessionId }))
}
