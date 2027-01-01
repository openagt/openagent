import type { Publish } from './on-git-host.js'
import type { ProfileAgentOptions, SessionOptions } from './session-options.js'

// The agent profiles: what one is, and which one a session is on. Node-free: the dashboard's page shows them.

/**
 * What a profile sets: the session options a session starts with where it picks none of its own.
 * `publish` may be `nothing`, "Off" said as such: with none set, a session started from the
 * dashboard commits.
 */
export type ProfileOptions = Omit<SessionOptions, 'host' | 'publish' | 'profiles' | 'caller' | 'agent-driver'> & { 'agent-driver'?: ProfileAgentOptions; publish?: Publish | 'nothing' }

/**
 * An agent profile, a profile for short (#2394): a name and a saved set of session options, made once
 * and used in any project or none. A session on it gets its options under the ones picked for that session
 * alone. Default is the one a session is on when none is picked, so its options are what every session
 * starts with (#3072), and what another profile leaves unset. It is built
 * in until it is changed, never removed or renamed.
 */
export interface Profile {
  /** The name as a path-safe word: what a pick and a session's record name it by. */
  id: string
  name: string
  options: ProfileOptions
}

/** Default's id. */
export const DEFAULT_PROFILE = 'default'

/** A profile's id: lower-case words joined by dashes. */
const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

export function isProfileId(id: unknown): id is string {
  return typeof id === 'string' && PROFILE_ID.test(id)
}

/** The id a profile's name gives: lower-case, its letters without their accents, every run of other characters one dash. */
export function profileIdOf(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** What a person may name a profile: a line of at most 40 characters that gives an id. */
export function isProfileName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 40 && isProfileId(profileIdOf(name))
}

/** Default as it is before anyone changes it: no option of its own, so each module's own default applies. */
export function builtInDefault(): Profile {
  return { id: DEFAULT_PROFILE, name: 'Default', options: {} }
}

/** Every profile, as a list shows them: Default first, as saved or built in, then the others by name. */
export function profilesIn(saved: readonly Profile[]): Profile[] {
  const others = saved.filter(profile => profile.id !== DEFAULT_PROFILE).sort((a, b) => a.name.localeCompare(b.name))
  return [saved.find(profile => profile.id === DEFAULT_PROFILE) ?? builtInDefault(), ...others]
}

/** The profile `id` names among `saved`; Default for none, or for one that is not there. */
export function profileOf(saved: readonly Profile[], id: string | undefined): Profile {
  const all = profilesIn(saved)
  return (id !== undefined ? all.find(profile => profile.id === id) : undefined) ?? all[0]!
}
