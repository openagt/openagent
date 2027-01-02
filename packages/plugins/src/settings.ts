import { COMPUTER, dataDir, PERSON, projectScope, type Scope, type Store } from '@openagt/local-data'
import type { ProjectRef } from './project-ref.js'
import { callerNow, type TeamCaller } from '@openagt/team'

/** Where a setting is kept: with the person, on this computer, or in one project. */
export type SettingScope = 'person' | 'computer' | 'project'

export const SETTING_SCOPES: readonly SettingScope[] = ['person', 'computer', 'project']

/**
 * A fact a module owns and other modules may read: a module's default account, a plugin's
 * Enabled row, the scheduler's pace. Declared by the package it is of; saved
 * through the store, in its scope.
 */
export interface Setting<T> {
  /** Its name: the module's name, a dot, then the setting's own (`tickets.enabled`). */
  readonly key: string
  readonly scope: SettingScope
  /** What it is until someone sets it. */
  readonly default: T
  /** A saved value read back; none for one that is not valid, and the default applies then. */
  parse(value: unknown): T | undefined
  /**
   * A pick each person makes for themselves (the agent provider of their next session): on a computer
   * shared by a team, a teammate's is kept apart from the computer's, which stays its first owner's.
   */
  readonly perPerson?: true
}

const SETTING_KEY = /^[a-z][a-z0-9-]*(\.[a-z][a-zA-Z0-9-]*)+$/

/** A setting, its key checked: the module's name, a dot, then the setting's own name. */
export function defineSetting<T>(setting: Setting<T>): Setting<T> {
  if (!SETTING_KEY.test(setting.key)) throw new Error(`${setting.key} is no setting key: the module's name, a dot, then the setting's name`)
  return setting
}

/** The file each scope keeps its settings in: one JSON object, by key. */
export const SETTINGS_FILE = 'settings.json'

/** The settings, read and written through the store. */
export interface Settings {
  /** A setting's value; its default when it was never set, or what was saved is not valid. `project` is the project of one kept per project. */
  get<T>(setting: Setting<T>, project?: ProjectRef): Promise<T>
  /** Save a setting's value, beside the others of its scope. */
  set<T>(setting: Setting<T>, value: T, project?: ProjectRef): Promise<void>
}

/**
 * The settings kept in `store`. A file that is missing or not a JSON object reads as no setting
 * set, so a hand-edited file never stops a module. A setting is saved into the file as the store
 * has it at that moment, so two saves of one scope at once, from this process or another, both stay.
 * Nothing is saved over a file that is not JSON: every setting a comma too many hides would be lost.
 */
export function settingsIn(store: Store): Settings {
  return {
    async get<T>(setting: Setting<T>, project?: ProjectRef): Promise<T> {
      const saved = parseSettings(await store.read(scopeOf(setting, project), SETTINGS_FILE))[keyOf(setting)]
      if (saved === undefined) return setting.default
      const value = setting.parse(saved)
      return value === undefined ? setting.default : value
    },
    async set<T>(setting: Setting<T>, value: T, project?: ProjectRef): Promise<void> {
      const scope = scopeOf(setting, project)
      let torn: string | undefined
      await store.save(
        scope,
        async files => {
          const text = await files.read(SETTINGS_FILE)
          torn = text?.trim() ? whyTorn(text) : undefined
          if (torn !== undefined) throw new Error(torn)
          const saved = { ...parseSettings(text), [keyOf(setting)]: value }
          const sorted = Object.fromEntries(Object.entries(saved).sort(([a], [b]) => a.localeCompare(b)))
          return { [SETTINGS_FILE]: `${JSON.stringify(sorted, null, 2)}\n` }
        },
      ).catch(async (err: unknown) => {
        if (torn === undefined) throw err
        throw new Error(`Not saved: ${await dataDir(scope)}/${SETTINGS_FILE} was edited and is not valid JSON, and saving would lose what it holds. Correct it, then try again (${torn}).`)
      })
    },
  }
}

/**
 * The key a setting is saved under: its own, or for a pick kept per person, a teammate's on a
 * computer shared by a team, `<key>@<their GitHub username>`, beside the first owner's.
 */
function keyOf(setting: Setting<unknown>): string {
  return setting.perPerson ? personKey(setting.key, callerNow()) : setting.key
}

/** `key` as `caller` keeps it: a teammate's `<key>@<their GitHub username>`, the first owner's, a guest's and the computer's `key`. */
function personKey(key: string, caller: TeamCaller | undefined): string {
  return caller && !caller.first && !caller.guest ? `${key}@${caller.login.toLowerCase()}` : key
}

/**
 * `settings` as `caller` has them, whoever this process acts for: their own picks, the rest as
 * they are. What a process acting for nobody, a scheduler, reads for a session it starts for a teammate.
 */
export function settingsAs(settings: Settings, caller: TeamCaller): Settings {
  const as = <T>(setting: Setting<T>): Setting<T> => {
    if (!setting.perPerson) return setting
    const { perPerson: _theirs, ...kept } = setting
    return { ...kept, key: personKey(setting.key, caller) }
  }
  return {
    get: (setting, project) => settings.get(as(setting), project),
    set: (setting, value, project) => settings.set(as(setting), value, project),
  }
}

/** A scope's settings file, read: nothing set when it is missing or not a JSON object. */
function parseSettings(text: string | undefined): Record<string, unknown> {
  if (text === undefined) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** What is wrong with a settings file that is not JSON, and where in it; none for one that is. */
function whyTorn(text: string): string | undefined {
  try {
    JSON.parse(text)
    return undefined
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

function scopeOf(setting: Setting<unknown>, project: ProjectRef | undefined): Scope {
  if (setting.scope === 'person') return PERSON
  if (setting.scope === 'computer') return COMPUTER
  if (project === undefined) throw new Error(`${setting.key} is kept per project: say which project`)
  return projectScope(project)
}

/**
 * The setting behind a plugin's Enabled row, in the scope the plugin keeps it: off until a person
 * switches it on, unless the distribution starts the plugin on. One kept per project has it on the
 * computer, for every project.
 */
export function enabledSetting(module: string, scope: Exclude<SettingScope, 'project'>, on: boolean): Setting<boolean> {
  return defineSetting({ key: `${module}.enabled`, scope, default: on, parse: value => (typeof value === 'boolean' ? value : undefined) })
}

/** A plugin's own row in one project: none, and the project follows every project's ({@link enabledSetting}). Saved as none, it is removed from the project's settings. */
export function ownEnabledSetting(module: string): Setting<boolean | undefined> {
  return defineSetting({ key: `${module}.enabled`, scope: 'project', default: undefined, parse: value => (typeof value === 'boolean' ? value : undefined) })
}
