import { useSyncExternalStore } from 'react'

// Which design a session's Designs tab shows: the one picked in its title, or the one whose card in
// the chat was clicked. None picked yet: the session's newest.

const shown = new Map<string, string>()
const listeners = new Set<() => void>()

const keyOf = (projectId: string, sessionId: string) => `${projectId}/${sessionId}`

/** Show this design in the session's Designs tab. */
export function showDesign(projectId: string, sessionId: string, folder: string): void {
  shown.set(keyOf(projectId, sessionId), folder)
  for (const listener of listeners) listener()
}

/** The design the session's Designs tab shows, if one was picked. */
export function useShownDesign(projectId: string, sessionId: string): string | undefined {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => shown.get(keyOf(projectId, sessionId)),
  )
}
