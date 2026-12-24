import type { ProfileOptions } from '@openagt/hooks'
import { sessionDefaults } from '../session-defaults.js'

/** What a session on the profile `profile` starts with, Default where none is named: what its box's menu shows as picked where the session picks nothing. */
export function onSessionDefaults(profile?: string): Promise<ProfileOptions> {
  return sessionDefaults(typeof profile === 'string' ? profile : undefined)
}
