import { useEffect, useState } from 'react'
import { runsAgain, usePolled, type ReadState } from '@openagt/ui/module'
import type { AgentMeta } from '@openagt/sessions'
import { readAhead, useRunsPace } from '@openagt/ui/module/sessions'
import { STARTING_AT_MOST_MS } from '@openagt/sessions/browser'
import { readAgentLogAhead } from './agent-log.js'
import { awaitingName } from './agent-label.js'
import { projectSessions } from './server.js'
import { useNamesRuns } from './agents.js'

// The session whose page is shown, polled: its page reads how it stands here, live or as it ended.
// The shell reads no list of sessions: the lists are their module's.
//
// A session just started is read more often while it is set up: until its card names its branch and
// its name has come. Its card says each step as the runner makes it, and at one read every two
// seconds a step that took one second was never seen. Never for longer than `STARTING_AT_MOST_MS`.
const EVERY_MS = 2000
const STARTING_EVERY_MS = 400

const keyOf = (projectId: string, agentId: string): string => `run:${projectId}:${agentId}`

/** Read a session, and an ended one's log, before its page is opened: the page then shows them in its first frame. A working one's page reads no saved log. */
export function readSessionAhead(projectId: string, agentId: string, ended: boolean): void {
  readAhead(keyOf(projectId, agentId), () => projectSessions.session(projectId, { agentId }))
  if (ended) readAgentLogAhead(projectId, agentId)
}

/**
 * The session `agentId` of `projectId`, read whole; none while it is not read, or is not there,
 * which `state` tells apart: `fresh` once a read has answered. While the daemon tells the page of
 * each change of the runs it is read at each, and polled only as a safety (`runs-changed.ts`).
 * `starting`: it was just started from this page.
 */
export function useRun(projectId: string | null, agentId: string | null, starting = false): { run: AgentMeta | null; reload: () => void; state: ReadState } {
  const naming = useNamesRuns()
  const [settingUp, setSettingUp] = useState(starting)
  const pace = useRunsPace(EVERY_MS)
  const { value: run, reload, state } = usePolled<AgentMeta | null>(
    projectId !== null && agentId !== null ? () => projectSessions.session(projectId, { agentId }) : null,
    null,
    settingUp ? STARTING_EVERY_MS : pace,
    [projectId, agentId],
    projectId !== null && agentId !== null ? { remember: keyOf(projectId, agentId) } : undefined,
    runsAgain(projectId ?? undefined),
  )
  const waited = starting && (run === null || (run.status === 'running' && run.branch === undefined) || awaitingName(run, naming))
  useEffect(() => {
    setSettingUp(waited)
    if (!waited) return
    const stop = setTimeout(() => setSettingUp(false), STARTING_AT_MOST_MS)
    return () => clearTimeout(stop)
  }, [waited, agentId])
  return { run, reload, state }
}
