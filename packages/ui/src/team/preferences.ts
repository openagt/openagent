import { readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { registryPath, registryPreferencesStore, type PreferencesStore, type RegistryFs } from '../registry.js'
import { currentCaller } from './caller.js'

// The dashboard's preferences (how it looks, the box's picks, the Overview's cards) on a computer
// shared by a team: each person's own. The first owner's are the computer's, the file they had before
// Team mode; everyone else's are a file of their own beside it, by their GitHub username, which
// starts empty: OpenAgent's defaults, not the first owner's look.

/** The folder of the teammates' own files, one each, by their GitHub username. */
export const peopleDir = (env: NodeJS.ProcessEnv): string => join(dirname(registryPath(env)), 'openagent-people')

/** Where a teammate's preferences are: `openagent-people/<login>/openagent.json`, beside the registry. */
export function personPreferencesEnv(env: NodeJS.ProcessEnv, login: string): NodeJS.ProcessEnv {
  return { XDG_CONFIG_HOME: join(peopleDir(env), login.toLowerCase()) }
}

/** The preferences of whoever the request is for: the computer's for its first owner, and with no team. */
export function teamPreferencesStore(env: NodeJS.ProcessEnv = process.env, fs?: RegistryFs): PreferencesStore {
  const computer = registryPreferencesStore(env, ...(fs ? [fs] : []))
  const theirs = (): PreferencesStore => {
    const caller = currentCaller()
    return caller && !caller.first && !caller.guest ? registryPreferencesStore(personPreferencesEnv(env, caller.login), ...(fs ? [fs] : [])) : computer
  }
  return {
    read: () => theirs().read(),
    save: preferences => theirs().save(preferences),
    patch: patch => theirs().patch(patch),
    pin: (session, pinned) => theirs().pin(session, pinned),
    // Everyone's: the computer's own, and each teammate's.
    async unpinDeleted(session) {
      const logins = await readdir(peopleDir(env)).catch((): string[] => [])
      await Promise.all([computer, ...logins.map(login => registryPreferencesStore(personPreferencesEnv(env, login), ...(fs ? [fs] : [])))].map(store => store.unpinDeleted(session)))
    },
  }
}
