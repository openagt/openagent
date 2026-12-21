import { onSessionMenu, type SessionMenuFacts } from '../rpc/reads.js'
import { readAhead, usePolled } from './use-async.js'

// What a session's menu says beyond its row in the sidebar (its session link, its resume command,
// whether it has a folder of its own), read for the menu on that row: the session's page has it all.

const keyOf = (projectId: string, agentId: string): string => `session-menu:${projectId}:${agentId}`

/** The facts as read; `null` for a session that is not there any more. `reading` until the first answer; `failed` when there was none, and `retry` asks again. */
export type SessionMenuRead = { state: 'reading' } | { state: 'read'; facts: SessionMenuFacts | null } | { state: 'failed'; retry: () => void }

/** Read at each opening of the menu (`opened` counts them), and again once the session starts or ends; what was read last stands meanwhile. */
export function useSessionMenuFacts(projectId: string, agentId: string, live: boolean, opened: number): SessionMenuRead {
  const { value, state, failing, reload } = usePolled<SessionMenuFacts | null>(() => onSessionMenu(projectId, agentId), null, null, [projectId, agentId, live, opened], { remember: keyOf(projectId, agentId) })
  if (state !== 'unknown') return { state: 'read', facts: value }
  return failing ? { state: 'failed', retry: () => void reload() } : { state: 'reading' }
}

/** Read as the pointer or the keyboard reaches the row's ⋯, before the press: the menu then opens with every item in its place. */
export function readSessionMenuAhead(projectId: string, agentId: string): void {
  readAhead(keyOf(projectId, agentId), () => onSessionMenu(projectId, agentId))
}
