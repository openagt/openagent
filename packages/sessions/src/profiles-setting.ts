import type { GitBranchesOptions } from './folder/branches-options.js'
import { PUBLISH_LEVELS, type Publish } from './on-git-host.js'
import { MODULE_NAME, defineSetting, settingsAs, type Settings } from '@openagt/plugins'
import { installedPicksOf } from './skills-options.js'
import { isProfileId, profileOf, type Profile, type ProfileOptions } from './profiles.js'
import type { TeamCaller } from '@openagt/team'
import { contextPickOf, type AgentPicks } from './session-options.js'

/** profiles': the profiles the person made, and Default once it was changed: on a computer shared by a team, each person's own. One that is no profile reads as none. */
export const PROFILES = defineSetting<Profile[]>({
  key: 'profiles.saved',
  scope: 'person',
  perPerson: true,
  default: [],
  parse: value => (Array.isArray(value) ? value.flatMap(item => profileFrom(item) ?? []) : undefined),
})

/**
 * The GitHub account the Default profile names, `caller`'s on a computer shared by a team: the one
 * their sessions work as where nothing else is picked. It may be one this computer no longer has.
 */
export async function defaultLogin(settings: Settings, caller?: TeamCaller): Promise<string | undefined> {
  const saved = await (caller ? settingsAs(settings, caller) : settings).get(PROFILES).catch((): Profile[] => [])
  return profileOf(saved, undefined).options.github?.account
}

/**
 * A saved profile, read: each module's slice as it was saved, so a profile keeps whatever the
 * modules' controls put in it. The fields the session engine takes from a profile as they are, the
 * agent provider with its model and effort, the accounts, the repos, the skills and plugins picks and
 * how far the work goes, are read strictly: one that is not as it should be is left out, and so is
 * a slice left with nothing.
 */
function profileFrom(value: unknown): Profile | undefined {
  if (!isMap(value)) return undefined
  const { id, name, options } = value
  if (!isProfileId(id) || typeof name !== 'string' || !name.trim()) return undefined
  const slices = Object.entries(isMap(options) ? options : {}).flatMap(([module, slice]): [string, Record<string, unknown>][] => {
    if (module === 'profiles' || !MODULE_NAME.test(module) || !isMap(slice)) return []
    const kept = checkedSlice(module, slice)
    return Object.keys(kept).length > 0 ? [[module, kept]] : []
  })
  const publish = isMap(options) ? options['publish'] : undefined
  return { id, name: name.trim(), options: { ...Object.fromEntries(slices), ...(isPublishChoice(publish) ? { publish } : {}) } as ProfileOptions }
}

/** Whether `value` is how far a profile's sessions take their work: a level, or `nothing`. */
export function isPublishChoice(value: unknown): value is Publish | 'nothing' {
  return value === 'nothing' || (PUBLISH_LEVELS as readonly unknown[]).includes(value)
}

/** A module's slice of a saved profile: the fields {@link profileFrom} reads strictly, each kept only as it should be, and the others as saved. */
function checkedSlice(module: string, slice: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = { ...slice }
  const names = (value: unknown): string[] | undefined => (Array.isArray(value) && value.length > 0 && value.every(one => typeof one === 'string' && one.trim()) ? [...(value as string[])] : undefined)
  // None named is a pick too, over the ones Default names.
  const namesOrNone = (value: unknown): string[] | undefined => (Array.isArray(value) && value.length === 0 ? [] : names(value))
  const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
  const keep = (field: string, read: (value: unknown) => unknown): void => {
    if (!(field in kept)) return
    const value = read(kept[field])
    if (value === undefined) delete kept[field]
    else kept[field] = value
  }
  if (module === 'github') keep('account', text)
  if (module === 'agent-driver') {
    // What an agent provider starts on is under its id, never beside it.
    for (const field of ['model', 'effort', 'account']) delete kept[field]
    keep('driver', text)
    keep('agents', value => {
      if (!isMap(value)) return undefined
      const agents = Object.entries(value).flatMap(([driver, picks]): [string, AgentPicks][] => {
        const read = Object.entries(isMap(picks) ? picks : {}).filter(([field, pick]) => ['model', 'effort', 'account'].includes(field) && text(pick) !== undefined)
        return read.length > 0 ? [[driver, Object.fromEntries(read.map(([field, pick]) => [field, text(pick)]))]] : []
      })
      return agents.length > 0 ? Object.fromEntries(agents) : undefined
    })
    keep('context', contextPickOf)
    keep('claude', namesOrNone)
    keep('codex', namesOrNone)
  }
  if (module === 'git-branches') keep('repos', reposFrom)
  if (module === 'skills') {
    keep('project', value => (value === 'all' || value === 'none' ? value : names(value)))
    keep('installed', installedPicksOf)
  }
  if (module === 'plugins') {
    keep('without', value => {
      const named = namesOrNone(value)
      const plugins = named?.filter(one => MODULE_NAME.test(one))
      return plugins !== undefined && (plugins.length > 0 || named!.length === 0) ? plugins : undefined
    })
  }
  return kept
}

/** The repos a profile's sessions get copies of, each with its name and its folder; an empty list is a pick too, over Default's. */
function reposFrom(value: unknown): NonNullable<GitBranchesOptions['repos']> | undefined {
  if (!Array.isArray(value)) return undefined
  const repos = value.flatMap(repo => (isMap(repo) && typeof repo['name'] === 'string' && repo['name'] && typeof repo['from'] === 'string' && repo['from'] ? [{ name: repo['name'], from: repo['from'], ...(typeof repo['base'] === 'string' && repo['base'] ? { base: repo['base'] } : {}) }] : []))
  return repos.length > 0 || value.length === 0 ? repos : undefined
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
