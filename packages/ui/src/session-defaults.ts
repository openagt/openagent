import { PROFILES, profileOptions, type ProfileOptions } from '@openagt/hooks'
import { distributionSettings } from './distribution-hooks.js'

/**
 * What a session on the profile `id` starts with, Default where none is named: on a machine shared
 * by a team, off the profiles of whoever asks.
 */
export async function sessionDefaults(id: string | undefined, env: NodeJS.ProcessEnv = process.env): Promise<ProfileOptions> {
  return profileOptions(await (await distributionSettings(env)).get(PROFILES), id)
}
