import { onSessionMenu, type SessionMenuFacts } from '../rpc/reads.js'
import { readAhead, useLoaded } from './use-async.js'

// What a session's menu says beyond its row in the sidebar (its session link, its resume command,
// whether it has a folder of its own), read for the menu on that row: the session's page has it all.

const keyOf = (projectId: string, agentId: string): string => `session-menu:${projectId}:${agentId}`

/** Read at each opening of the menu (`opened` counts them), and again once the session starts or ends; null until then. */
export function useSessionMenuFacts(projectId: string, agentId: string, live: boolean, opened: number): SessionMenuFacts | null {
  return useLoaded<SessionMenuFacts | null>(() => onSessionMenu(projectId, agentId), null, [projectId, agentId, live, opened], { remember: keyOf(projectId, agentId) })
}

/** Read as the pointer or the keyboard reaches the row's ⋯, before the press: the menu then opens with every item in its place. */
export function readSessionMenuAhead(projectId: string, agentId: string): void {
  readAhead(keyOf(projectId, agentId), () => onSessionMenu(projectId, agentId))
}
