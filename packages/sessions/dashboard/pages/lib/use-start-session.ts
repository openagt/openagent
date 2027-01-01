import { useAction } from '@openagt/ui/module'
import type { SessionStart } from '../../../src/in-dashboard/server.js'
import { projectSessions } from '../../parts/server.js'

// Starting a session from the box: this computer's sessions answer the new session's id, or say in
// words why there is none, and the box does not hand-roll the busy/error/finally scaffold useAction
// owns.
export function useStartSession(): {
  busy: boolean
  error: string | null
  reset: () => void
  /** Start the session; resolves with its id, or `undefined` (error state set). */
  start: (projectId: string, prompt: string, picks?: Omit<SessionStart, 'prompt'>) => Promise<{ sessionId: string } | undefined>
} {
  const { busy, error, reset, run } = useAction()
  const start = async (projectId: string, prompt: string, picks: Omit<SessionStart, 'prompt'> = {}) => {
    const outcome = await run(() => projectSessions.start(projectId, { ...picks, prompt }), 'Could not start the agent.')
    return outcome.ok ? outcome.value : undefined
  }
  return { busy, error, reset, start }
}
