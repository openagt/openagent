import { usePreferences, usePreferencesLoaded } from '@openagt/ui/module'
import { pinSession } from '@openagt/ui/module/sessions'

const NONE: readonly string[] = []

/** The sessions the person pinned, by their sessions' ids, in the order they pinned them. */
export function usePinnedSessions(): readonly string[] {
  return usePreferences().pinnedSessions ?? NONE
}

/** Whether a session is pinned, and what pins it or takes its pin off: none until the preferences are read, since which of the two it does is not known before. */
export function usePin(sessionId: string): { pinned: boolean; toggle?: () => void } {
  const loaded = usePreferencesLoaded()
  const pinned = usePinnedSessions().includes(sessionId)
  return { pinned, ...(loaded ? { toggle: () => pinSession(sessionId, !pinned) } : {}) }
}
