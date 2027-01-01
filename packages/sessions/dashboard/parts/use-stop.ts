import { useEffect, useState, useSyncExternalStore } from 'react'
import { projectSessions } from './server.js'

// One Stop per session, whichever control presses it (the message box's square and its Esc, the
// session's menu): pressed in one, each reads "Stopping…". A Stop OpenAgent says it signalled holds
// until the session is no longer live, so it cannot be fired again while its end is on the way: a second
// signal kills the agent. A Stop it refused holds nothing, and says why at the control pressed.

/** A Stop on its way to OpenAgent, or one it signalled. */
type Pressed = 'sent' | 'landed'

const pressed = new Map<string, Pressed>()
const listeners = new Set<() => void>()

function set(key: string, state: Pressed | undefined): void {
  if (state) pressed.set(key, state)
  else pressed.delete(key)
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The Stop of one session: whether it reads "Stopping…", why the last press here was refused, and the press. */
export function useStop(projectId: string, sessionId: string | undefined, live: boolean): { stopping: boolean; error: string | null; stop: () => void } {
  const key = sessionId ? `${projectId}\0${sessionId}` : undefined
  const state = useSyncExternalStore(subscribe, () => (key ? pressed.get(key) : undefined), () => undefined)
  // Why a Stop was refused, said in the session it was pressed in, however late the refusal comes back.
  const [refused, setRefused] = useState<{ key: string; error: string } | null>(null)
  // Released once the session is no longer live: a message continues the same session (#762), which is to be stoppable again.
  useEffect(() => {
    if (key && !live && state === 'landed') set(key, undefined)
  }, [key, live, state])
  const stop = (): void => {
    if (!key || sessionId === undefined || pressed.has(key)) return
    set(key, 'sent')
    setRefused(null)
    projectSessions.stop(projectId, { sessionId })
      .then(result => {
        set(key, result.ok ? 'landed' : undefined)
        if (!result.ok) setRefused({ key, error: result.error })
      })
      .catch((err: unknown) => {
        set(key, undefined)
        setRefused({ key, error: err instanceof Error ? err.message : 'Could not stop the agent.' })
      })
  }
  return { stopping: state === 'sent' || (state === 'landed' && live), error: refused && refused.key === key ? refused.error : null, stop }
}
