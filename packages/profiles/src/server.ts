import { DEFAULT_PROFILE, PROFILES, isProfileId, isProfileName, isPublishChoice, profileIdOf, profilesIn, type Profile, type ProfileOptions } from '@openagt/sessions'
import { MODULE_NAME } from '@openagt/plugins'
import { act, read, type RpcComputerHost } from '@openagt/ui/rpc'

// profiles' server part (#2394): a profile is a name and a saved set of session options, made once and
// used in any project or none, kept with the person through the store (sessions'
// `PROFILES`). Settings › Agent profiles lists them, edits them, makes new ones and removes them; Default is edited like the others and never
// removed or renamed: it is what every session starts with, unless another is picked for it under
// the message box (#3072). What a profile's options hold is each module's own, written by its control
// among the profile's rows and read back strictly by the setting.

export type { Profile, ProfileOptions } from '@openagt/sessions'

/** What a page sends to save a profile: a new one has a name and no id yet; of one there is, what is left out stays as it is. */
export interface ProfileChange {
  id?: string
  name?: string
  /** Its session options, a slice per module, as the modules' controls among its rows wrote them, and how far its sessions take their work. */
  options?: ProfileOptions
}

/** What saving a profile answered: done, with its id, or why not. */
export type ProfileSaved = { ok: true; id: string } | { ok: false; error: string }

/** What another change of the profiles answered: done, or why not. */
export type ProfileResult = { ok: true } | { ok: false; error: string }

/** Every profile, Default first. */
export const profiles = read(async (host: RpcComputerHost, _input: object): Promise<Profile[]> => profilesIn(await host.settings.get(PROFILES)))

/** The saves, one after another: each reads the profiles kept, changes them and keeps them again, so two at once would keep one. */
let saves: Promise<unknown> = Promise.resolve()

function inTurn<T>(save: () => Promise<T>): Promise<T> {
  const done = saves.then(save)
  // A failed save must not stop the next; its caller still gets the error.
  saves = done.catch(() => {})
  return done
}

/**
 * Save a profile: a new one under the id its name gives, what changed of an existing one under its
 * own. The name must give an id no other profile has; else nothing is written and the reason is
 * said. Of the options, each module's slice is kept, and how far the work goes, and never a profile
 * of their own.
 */
export const saveProfile = act(async (host: RpcComputerHost, change: ProfileChange): Promise<ProfileSaved> => {
  if (typeof change !== 'object' || change === null) return { ok: false, error: 'That is no agent profile.' }
  if (change.id !== undefined && !isProfileId(change.id)) return { ok: false, error: 'That is no agent profile id.' }
  return inTurn(async () => {
    const saved = await host.settings.get(PROFILES)
    const all = profilesIn(saved)
    const was = change.id === undefined ? undefined : all.find(profile => profile.id === change.id)
    if (change.id !== undefined && !was) return { ok: false, error: 'That agent profile was removed. Create it again.' }
    const asked = change.name ?? was?.name
    if (!isProfileName(asked)) return { ok: false, error: 'A name needs at least one letter (a-z) or digit, and at most 40 characters.' }
    const name = asked.trim()
    const id = was?.id ?? profileIdOf(name)
    const taken = was ? undefined : all.find(profile => profile.id === id)
    if (taken) return { ok: false, error: `There is already an agent profile named ${taken.name}. Pick another name.` }
    if (id === DEFAULT_PROFILE && name !== 'Default') return { ok: false, error: 'Default keeps its name.' }
    const options = change.options === undefined && was ? was.options : optionsOf(change.options)
    await host.settings.set(PROFILES, [...saved.filter(profile => profile.id !== id), { id, name, options }])
    return { ok: true, id }
  })
})

/** Of `given`, what a profile holds: the modules' slices, each an object under a module's name, no profile among them, and how far the work goes. */
function optionsOf(given: unknown): ProfileOptions {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return {}
  return Object.fromEntries(
    Object.entries(given).filter(([key, value]) => (key === 'publish' ? isPublishChoice(value) : key !== 'profiles' && MODULE_NAME.test(key) && typeof value === 'object' && value !== null && !Array.isArray(value))),
  ) as ProfileOptions
}

/** Remove a profile; Default stays. */
export const removeProfile = act(async (host: RpcComputerHost, { id }: { id: string }): Promise<ProfileResult> => {
  if (!isProfileId(id)) return { ok: false, error: 'That is no agent profile id.' }
  if (id === DEFAULT_PROFILE) return { ok: false, error: 'Default stays.' }
  return inTurn(async () => {
    const saved = await host.settings.get(PROFILES)
    if (saved.some(profile => profile.id === id)) await host.settings.set(PROFILES, saved.filter(profile => profile.id !== id))
    return { ok: true }
  })
})
