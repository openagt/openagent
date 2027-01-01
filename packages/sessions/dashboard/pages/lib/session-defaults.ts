import { DEFAULT_PROFILE } from '../../../src/browser.js'
import type { ProfileOptions } from '../../../src/profiles.js'
import type { SessionOptions } from '../../../src/session-options.js'
import { usePolled } from '@openagt/ui/module'
import type { PublishPick } from '../../../src/in-dashboard/publish-levels.js'
import { sessionsServer } from '../../parts/server.js'

/** How often they are read again, besides at once when the page's tab is shown again: they are edited in another. */
const DEFAULTS_MS = 30_000

/** What a session starts with where it picks nothing. */
export interface SessionDefaults {
  /** Each module's options, as its controls take them. */
  options: SessionOptions
  /** How far its work goes when it finishes; none where the profile does not say. */
  publish?: PublishPick
}

/** What a session on `profile` starts with, Default where none is named (`profileDefaults`); undefined until it is read. */
export function useSessionDefaults(profile: string = DEFAULT_PROFILE): SessionDefaults | undefined {
  const { value } = usePolled<ProfileOptions | undefined>(() => sessionsServer.profileDefaults({ profile }), undefined, DEFAULTS_MS, [profile], { remember: `session-defaults:${profile}` })
  if (value === undefined) return undefined
  const { publish, ...options } = value
  return { options, ...(publish !== undefined ? { publish } : {}) }
}
