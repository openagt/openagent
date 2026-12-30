import type { SettingScope } from './settings.js'

/**
 * What makes a module a plugin: an Enabled row, a setting kept per person, per computer or per
 * project. One kept per project has a row for every project too, which a project follows until it
 * is switched there.
 */
export interface PluginInfo {
  scope: SettingScope
  /** Its name as a person reads it ("Automations"): its module's name when unsaid. */
  label?: string
  /** What it does, in one short sentence: what its package says of itself when unsaid. */
  about?: string
  /** No session goes without it while it is on: what it does is this computer's, so it is not among the plugins a session, or an agent profile, picks from. */
  everySession?: true
}

/**
 * A module's Node part: what its package's `./module` entry default-exports. What it gives another
 * package is beside these, under that package's name, in the shape that package says (#3220):
 * `sessions: { beforeAgent }` is a `SessionPlugin` of `@openagt/sessions/plugin`.
 */
export interface ModuleDefinition {
  /** Its name: its package's name without the scope (`git-branches`), as run options and settings name it. */
  name: string
  /** For a plugin: where its Enabled row is kept. A module without it has no switch: it is always on. */
  plugin?: PluginInfo
  /** For one with no switch, `computer`: this computer's and no project's, there with no project added; what it keeps is in the person's home folder. Every project's when unsaid. A plugin is whose its Enabled row is. */
  for?: 'computer'
}

/** Whether a module is this computer's, and no project's: a plugin whose Enabled row is no project's, or one that says so (`for`). */
export function isComputers(module: ModuleDefinition): boolean {
  return module.plugin ? module.plugin.scope !== 'project' : module.for === 'computer'
}

/**
 * Type a module's default export: `export default defineModule({ ... })`. One that gives other packages
 * functions names their types, `defineModule<SessionPlugin & GithubPlugin>({ ... })`: a key none of
 * them has is a type error, also with no type named.
 */
export function defineModule<Gives = unknown>(definition: ModuleDefinition & NoInfer<Gives>): ModuleDefinition & Gives {
  return definition as ModuleDefinition & Gives
}

/** What a module may be named: lower-case words joined by dashes. */
export const MODULE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
