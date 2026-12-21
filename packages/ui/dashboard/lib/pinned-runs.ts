import { updatePreferences, usePreferences, usePreferencesLoaded } from './preferences.js'

const NONE: readonly string[] = []

/** The sessions the person pinned, by their runs' ids, in the order they pinned them. */
export function usePinnedRuns(): readonly string[] {
  return usePreferences().pinnedRuns ?? NONE
}

/** Whether a session is pinned, and what pins it or takes its pin off: none until the preferences are read, since a press writes the whole list of pins. */
export function usePin(agentId: string): { pinned: boolean; toggle?: () => void } {
  const all = usePinnedRuns()
  const loaded = usePreferencesLoaded()
  const pinned = all.includes(agentId)
  return { pinned, ...(loaded ? { toggle: () => updatePreferences({ pinnedRuns: pinned ? all.filter(id => id !== agentId) : [...all, agentId] }) } : {}) }
}
