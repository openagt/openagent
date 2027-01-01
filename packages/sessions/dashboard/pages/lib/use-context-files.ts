import { useEffect } from 'react'
import { usePolled } from '@openagt/ui/module'
import { SESSIONS_ID } from '@openagt/ui/module/sessions'
import { useContextSet, type ContextSet } from './use-context-set.js'
import { projectSessions } from '../../parts/server.js'

/** Stable, so `files` keeps one identity while there are none. */
const NO_FILES: string[] = []

/**
 * What a message box points a session at: the files to pick from, and the Context picked of them.
 *
 * The files are the project's (`git ls-files`), or with a session its worktree's (#815), the same
 * checkout the session's branch, Serve and open-folder act on; polled, so a file the agent creates
 * shows up rather than waiting for a reload. None with no project: it has no checkout.
 *
 * The picked Context is one project's, and a session's box sends it with its next message, so
 * another project or session starts fresh, and so does each change of `asked`. Keyed off what is
 * shown rather than the click, because Back and Forward change it too.
 */
export function useContextFiles(projectId: string, sessionId: string | null, asked = 0): { files: string[]; contextSet: ContextSet } {
  const contextSet = useContextSet()
  useEffect(() => {
    contextSet.reset()
    // `reset` is a fresh closure each render; what is shown is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, sessionId, asked])
  const { value: files } = usePolled<string[]>(
    projectId !== SESSIONS_ID ? () => projectSessions.files(projectId, sessionId !== null ? { sessionId } : {}) : null,
    NO_FILES,
    10_000,
    [projectId, sessionId],
  )
  return { files, contextSet }
}
