import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV } from './names.js'
import { isSkillName, type SkillsOptions } from '@openagt/skills'
import { DEFAULT_PROFILE, isProfileId, profileOf, type Profile } from '../profiles.js'
import { DISTRIBUTION_ENV, MODULE_NAME, createHooks, loadHandedDown, type Settings } from '@openagt/hooks'
import { PROFILES } from '../profiles-setting.js'
import { profileOptions } from '../profile-options.js'

/**
 * The profile a run is on (#2394): a name and a saved set of run options, kept with the person (the
 * catalog's `profiles.saved`). Whoever starts the run names it in the environment
 * ({@link PROFILE_ENV}); a resumed run goes on with the one its record names. None named, or one
 * this computer does not have (a profile deleted since), is Default, said on `log`.
 */

/** The profile named for this run, by its id, read off the environment: none for Default. */
export function profileNamed(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const id = env[PROFILE_ENV]?.trim()
  if (!id) return undefined
  if (!isProfileId(id)) throw new Error(`${PROFILE_ENV} is no agent profile id: ${id}`)
  return id === DEFAULT_PROFILE ? undefined : id
}

/**
 * The profile `id` names, as `settings` keep it, or Default when it names none, or none of them; a
 * store that cannot be read has only Default. Its options are what a run on it starts with, Default's
 * for what it leaves unset, but for Default's GitHub account: github reads it itself, as
 * it gives way where this computer no longer has it, and one a profile of its own names does not.
 */
export async function runProfile(id: string | undefined, settings: Settings, log: (line: string) => void = () => {}): Promise<Profile> {
  const saved = await settings.get(PROFILES).catch((): Profile[] => [])
  const profile = profileOf(saved, id)
  if (id !== undefined && profile.id !== id) log(`[agent-runner] no agent profile ${id} on this computer: the run is on Default`)
  const { github: _github, ...options } = profileOptions(saved, profile.id)
  const account = profile.id === DEFAULT_PROFILE ? undefined : profile.options.github?.account
  return { ...profile, options: { ...options, ...(account !== undefined ? { github: { account } } : {}) } }
}

/** The settings of the distribution handed down to this process, as read last, by the file they were read off. */
let read: { file: string; settings: Promise<Settings> } | undefined

/**
 * The settings of the distribution handed down to this process, which the person's profiles are
 * read through, read once for each distribution file: its modules were found and loaded again at
 * every call, a thousand file calls of each page's first batch. With none handed down, none to
 * read, and a run is on Default.
 */
export function handedDownSettings(env: NodeJS.ProcessEnv = process.env): Promise<Settings> {
  const file = env[DISTRIBUTION_ENV] ?? ''
  if (read?.file !== file) {
    const settings = loadHandedDown(env).then(modules => createHooks(modules ?? []).settings)
    // A distribution that did not load is read again at the next call, not kept as its answer.
    settings.catch(() => {
      if (read?.settings === settings) read = undefined
    })
    read = { file, settings }
  }
  return read.settings
}

/** Which of the project's own skills a run gets: every one, none, or the ones named; its profile's when absent. */
export type ProjectSkillsPick = NonNullable<SkillsOptions['project']>

/** Which of the skills installed on the computer a run gets (`true`) or goes without (`false`), by name, over each one's default. */
export type InstalledSkillsPick = NonNullable<SkillsOptions['installed']>

/**
 * A session's picks for its run, made beside the message box for that run alone and kept on its
 * record, over its profile's: the enabled plugins it goes without, so it gets none of their skills
 * nor their steps, which of the project's own skills stay in its checkout, and which of the skills
 * installed on the computer it gets. Named in the environment with the profile
 * ({@link PLUGINS_WITHOUT_ENV}, {@link PROJECT_SKILLS_ENV}, {@link INSTALLED_SKILLS_ENV}).
 */
export interface SessionPicks {
  /** The plugins the run goes without, by name: none of them for an empty list. */
  without?: string[]
  project?: ProjectSkillsPick
  installed?: InstalledSkillsPick
}

/** A pick of installed skills as {@link INSTALLED_SKILLS_ENV} says it: `name:on` or `name:off`, comma-separated. */
export function installedSkillsWords(pick: InstalledSkillsPick): string {
  return Object.entries(pick).map(([name, on]) => `${name}:${on ? 'on' : 'off'}`).join(',')
}

/** A pick of installed skills read off {@link INSTALLED_SKILLS_ENV}; a word that is no skill's name with `on` or `off` refuses. */
function installedSkillsRead(words: string): InstalledSkillsPick | undefined {
  const pick: InstalledSkillsPick = {}
  for (const word of words.split(',').map(one => one.trim()).filter(Boolean)) {
    const [name, said, more] = word.split(':')
    if (!isSkillName(name) || (said !== 'on' && said !== 'off') || more !== undefined) throw new Error(`${INSTALLED_SKILLS_ENV} is no list of skill names, each with :on or :off: ${word}`)
    pick[name] = said === 'on'
  }
  return Object.keys(pick).length > 0 ? pick : undefined
}

/**
 * The picks named for this run in the environment; none where nothing is set. The plugins'
 * variable set to nothing is a pick too: the run goes without none of them, whatever its profile
 * leaves out. A word that is no plugin's or skill's name refuses.
 */
export function sessionPicksNamed(env: NodeJS.ProcessEnv = process.env): SessionPicks {
  const names = (variable: string, isName: (name: string) => boolean, what: string): string[] => {
    const list = (env[variable] ?? '').split(',').map(name => name.trim()).filter(Boolean)
    const odd = list.find(name => !isName(name))
    if (odd !== undefined) throw new Error(`${variable} is no list of ${what} names: ${odd}`)
    return [...new Set(list)]
  }
  const without = env[PLUGINS_WITHOUT_ENV] !== undefined ? names(PLUGINS_WITHOUT_ENV, name => MODULE_NAME.test(name), 'plugin') : undefined
  const project = env[PROJECT_SKILLS_ENV]?.trim()
  const kept = !project ? undefined : project === 'all' || project === 'none' ? project : names(PROJECT_SKILLS_ENV, isSkillName, 'skill')
  const installed = installedSkillsRead(env[INSTALLED_SKILLS_ENV] ?? '')
  return { ...(without ? { without } : {}), ...(kept !== undefined ? { project: kept } : {}), ...(installed !== undefined ? { installed } : {}) }
}

/** Whether any pick is made. */
export function anyPick(picks: SessionPicks): boolean {
  return picks.without !== undefined || picks.project !== undefined || picks.installed !== undefined
}
