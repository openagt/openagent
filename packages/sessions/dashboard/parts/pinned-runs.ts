import { usePreferences, usePreferencesLoaded } from '@openagt/ui/module'
import { pinRun } from '@openagt/ui/module/sessions'

const NONE: readonly string[] = []

/** The sessions the person pinned, by their runs' ids, in the order they pinned them. */
export function usePinnedRuns(): readonly string[] {
  return usePreferences().pinnedRuns ?? NONE
}

/** Whether a session is pinned, and what pins it or takes its pin off: none until the preferences are read, since which of the two it does is not known before. */
export function usePin(agentId: string): { pinned: boolean; toggle?: () => void } {
  const loaded = usePreferencesLoaded()
  const pinned = usePinnedRuns().includes(agentId)
  return { pinned, ...(loaded ? { toggle: () => pinRun(agentId, !pinned) } : {}) }
}
