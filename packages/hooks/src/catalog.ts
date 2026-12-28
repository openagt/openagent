import { MODULE_NAME } from './module.js'
import { PUBLISH_LEVELS, contextPickOf, installedPicksOf, profileAgentOver, type AgentPicks, type GitBranchesOptions, type ProfileAgentOptions, type Publish, type RunOptions } from './run.js'
import { addressOfRemote } from './repository-address.js'
import { defineSetting } from './settings.js'

// The catalog (#2394): the settings modules own and other modules read, declared here beside the
// hooks, so a reader names the setting and never the module that saves it. Each is saved through
// the store, in its scope (`settings.ts`).

/**
 * The person's name and picture, as OpenAgent shows them: what they set in Settings › Profile,
 * theirs and not a git host's. What is unset is the
 * computer's: git's name, and their initials.
 */
export interface PersonInfo {
  /** What they are called. */
  name?: string
  /** A picture of them: an https address. */
  picture?: string
  /** The login at a git host the name and picture were last copied from. */
  login?: string
}

/** What a person may be called: one line, at most 60 characters. */
export function isPersonName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 60 && !/[\u0000-\u001f\u007f]/.test(name)
}

/** A picture's address OpenAgent keeps: only one on the web. */
export function isPictureAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2000) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** user-info's: the person's name and picture. A part that is not valid reads as unset, and the rest stays. */
export const PERSON_INFO = defineSetting<PersonInfo>({
  key: 'user-info.person',
  scope: 'person',
  default: {},
  parse: value => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const { name, picture, login } = value as Record<string, unknown>
    return {
      ...(isPersonName(name) ? { name: name.trim() } : {}),
      ...(isPictureAddress(picture) ? { picture } : {}),
      ...(typeof login === 'string' && login ? { login } : {}),
    }
  },
})

/**
 * What a profile sets: the run options a session starts with where it picks none of its own.
 * `publish` may be `nothing`, "Off" said as such: with none set, a session started from the
 * dashboard commits.
 */
export type ProfileOptions = Omit<RunOptions, 'host' | 'publish' | 'profiles' | 'caller' | 'agent-driver'> & { 'agent-driver'?: ProfileAgentOptions; publish?: Publish | 'nothing' }

/**
 * An agent profile, a profile for short (#2394): a name and a saved set of run options, made once
 * and used in any project or none. A run on it gets its options under the ones picked for that run
 * alone. Default is the one a run is on when none is picked, so its options are what every session
 * starts with (#3072), and what another profile leaves unset ({@link profileOptions}). It is built
 * in until it is changed, never removed or renamed.
 */
export interface Profile {
  /** The name as a path-safe word: what a pick and a run's record name it by. */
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

/** The id a profile's name gives: lower-case, every run of other characters one dash. */
export function profileIdOf(name: string): string {
  return name
    .trim()
    .toLowerCase()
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

/** profiles': the profiles the person made, and Default once it was changed: on a machine shared by a team, each person's own. One that is no profile reads as none. */
export const PROFILES = defineSetting<Profile[]>({
  key: 'profiles.saved',
  scope: 'person',
  perPerson: true,
  default: [],
  parse: value => (Array.isArray(value) ? value.flatMap(item => profileFrom(item) ?? []) : undefined),
})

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

/**
 * What a session on the profile `id` starts with, among `saved`: the profile's options, and
 * Default's for what it leaves unset, field by field within a module's slice, and
 * within what each coding agent starts on ({@link profileAgentOver}).
 */
export function profileOptions(saved: readonly Profile[], id: string | undefined): ProfileOptions {
  const base = profileOf(saved, undefined).options
  const own = profileOf(saved, id).options
  if (own === base) return base
  const merged: Record<string, unknown> = { ...base, ...own }
  for (const [module, slice] of Object.entries(base)) {
    const over: unknown = (own as Record<string, unknown>)[module]
    if (isMap(slice) && isMap(over)) merged[module] = module === 'agent-driver' ? profileAgentOver(over, slice) : { ...slice, ...over }
  }
  return merged as ProfileOptions
}

/**
 * A saved profile, read: each module's slice as it was saved, so a profile keeps whatever the
 * modules' controls put in it. The fields the run engine takes from a profile as they are, the
 * coding agent with its model and effort, the accounts, the repos, the skills and plugins picks and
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
    // What a coding agent starts on is under its id, never beside it.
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

/**
 * sessions': each run started on this computer is named by a small model, in a few words; off,
 * a run is listed by what it was asked. A Start that brings a name of its own is named that.
 */
export const NAME_RUNS = defineSetting<boolean>({
  key: 'agent-driver.name-runs',
  scope: 'computer',
  perPerson: true,
  default: true,
  parse: value => (typeof value === 'boolean' ? value : undefined),
})

/**
 * How often at most a scheduled command starts on a computer, where a person set it there:
 * whenever its check finds work, or a wait from its last start (`6h`, `2d`), counted from a time
 * of day when it has one (`at`, `HH:MM`), since the pick was made (`since`, ISO).
 */
export type SchedulePace = { work: true } | { every: string; at?: string; since: string }

/**
 * Who switched a scheduled command on: a person (on a machine shared by a team, a teammate, by
 * their GitHub username; on a machine of one person, none named: that person), an agent's run, or
 * a plugin whose switch brought its rows on with it.
 */
export interface SwitchedOnBy {
  /** The teammate, by their GitHub username; with `agent`, whose run it was. */
  login?: string
  /** Their name, as GitHub has it. */
  name?: string
  /** The run whose agent switched it on, by its id. */
  agent?: string
  /** The plugin switched on with it, by its module's name. */
  plugin?: string
}

/** What a computer keeps of one scheduled command, where a person set it there: when they switched it on and who did, and its pace. */
export interface ScheduledCommandPicks {
  /** When it was switched on on this computer, ISO: it is off without. */
  on?: string
  /** Who switched it on; none for a switch from before it was kept. */
  by?: SwitchedOnBy
  pace?: SchedulePace
}

/** A project's scheduled commands as a computer keeps them, by the command as a person types it without its slash (`work-queue`). */
export type ScheduledCommands = Record<string, ScheduledCommandPicks>

/**
 * scheduled-agents' (#2394, decision 9): the scheduled commands this computer runs, by the
 * project's id, each with when it was switched on here and the pace set here. Kept per computer:
 * each machine switches its own on. The queue reads whether `work-queue` starts by itself, and how
 * often. A part that is not valid reads as unset, and the rest stays.
 */
export const SCHEDULED_COMMANDS = defineSetting<Record<string, ScheduledCommands>>({
  key: 'scheduled-agents.commands',
  scope: 'computer',
  default: {},
  parse: value => {
    if (!isMap(value)) return undefined
    const projects = Object.entries(value).flatMap(([project, commands]): [string, ScheduledCommands][] => {
      const kept = isMap(commands) ? Object.entries(commands).flatMap(([command, picks]) => picksFrom(command, picks)) : []
      return kept.length > 0 ? [[project, Object.fromEntries(kept)]] : []
    })
    return Object.fromEntries(projects)
  },
})

/**
 * Whether `value` names a branch the way git lets a branch be named (`git check-ref-format
 * --branch`), told without running git. A branch a run starts from ends up on a command line, so a
 * word that could be read there as an option (a leading `-`), or that git would read as something
 * other than one branch (`a..b`, `x@{1}`, `HEAD`), is not a name.
 */
export function isBranchName(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || value.length > 255) return false
  if (value === 'HEAD' || value === '@' || value.startsWith('-')) return false
  // What git refuses anywhere in a ref: a space, a control character, and the characters its
  // revision syntax uses.
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(value) || value.includes('..') || value.includes('@{')) return false
  if (value.endsWith('.')) return false
  return value.split('/').every(part => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'))
}

/**
 * Where a project's runs start their own branch, when it is not origin's default branch: the
 * branch the project's folder is on, whatever that is by then, one of origin's branches, by name,
 * or one of the folder's own branches, as committed there (never pushed, perhaps), by name.
 */
export type StartFrom = { kind: 'local' } | { kind: 'published'; branch: string } | { kind: 'branch'; branch: string }

/** The cap on the projects {@link START_FROM} keeps, so a hand-edited file cannot bloat. */
const START_FROM_LIMIT = 200

/**
 * git-branches': where every next run of a project started on this computer starts from, picked in
 * the row above the launcher's box, by the project's id; a project with none starts from origin's
 * default branch. A run whose options name a branch to start from (`GitBranchesOptions.base`)
 * starts there instead. A pick that is not one reads as none.
 */
export const START_FROM = defineSetting<Record<string, StartFrom>>({
  key: 'git-branches.startFrom',
  scope: 'computer',
  perPerson: true,
  default: {},
  parse: value => {
    if (!isMap(value)) return undefined
    const picks = Object.entries(value).flatMap(([id, pick]): [string, StartFrom][] => {
      if (id === '' || !isMap(pick)) return []
      if (pick['kind'] === 'local') return [[id, { kind: 'local' }]]
      if ((pick['kind'] === 'published' || pick['kind'] === 'branch') && isBranchName(pick['branch'])) return [[id, { kind: pick['kind'], branch: pick['branch'] }]]
      return []
    })
    return Object.fromEntries(picks.slice(0, START_FROM_LIMIT))
  },
})

/** Where a person changes {@link SCHEDULED_COMMANDS}: scheduled-agents' page, by its segment and its name. */
export const SCHEDULED_COMMANDS_PAGE = { segment: 'automations', label: 'Automations' } as const

/** One command's picks, read strictly: a switch is a time, a pace one of its two readings; a command with neither is none. */
function picksFrom(command: string, value: unknown): [string, ScheduledCommandPicks][] {
  if (!isMap(value)) return []
  const on = typeof value['on'] === 'string' && !Number.isNaN(Date.parse(value['on'])) ? { on: value['on'] } : {}
  const by = on.on !== undefined ? switchedOnByOf(value['by']) : undefined
  const pace = paceFrom(value['pace'])
  return on.on !== undefined || pace !== undefined ? [[command, { ...on, ...(by ? { by } : {}), ...(pace ? { pace } : {}) }]] : []
}

/** Who switched a command on, as far as `value` says it: its parts that are words, the rest left out; none for no map. */
export function switchedOnByOf(value: unknown): SwitchedOnBy | undefined {
  if (!isMap(value)) return undefined
  const word = (key: keyof SwitchedOnBy) => (typeof value[key] === 'string' && value[key] !== '' && (value[key] as string).length <= 200 ? { [key]: value[key] as string } : {})
  return { ...word('login'), ...word('name'), ...word('agent'), ...word('plugin') }
}

function paceFrom(value: unknown): SchedulePace | undefined {
  if (!isMap(value)) return undefined
  if (value['work'] === true) return { work: true }
  const { every, at, since } = value
  if (typeof every !== 'string' || typeof since !== 'string' || (at !== undefined && typeof at !== 'string')) return undefined
  return { every, ...(typeof at === 'string' ? { at } : {}), since }
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One project on this computer's list, as the projects module keeps it. */
export interface ProjectRecord {
  /** Stable, URL-safe, made from its folder's path: what every address and read names it by. */
  id: string
  /** Its folder: an absolute path. */
  path: string
  /** When it was added, ISO. */
  addedAt: string
  /** What the person calls it, in place of its repository's name: one line, trimmed, at most {@link PROJECT_LABEL_MAX} characters. */
  label?: string
  /** What the project is, in the person's words (the Overview's Projects card): trimmed, at most {@link PROJECT_DESCRIPTION_MAX} characters, its lines kept. */
  description?: string
  /** Its mark's colour, one of {@link PROJECT_COLORS}; none: the dashboard's own pick for it. */
  color?: ProjectColor
  /** Its mark's picture, over the colour: a PNG or WebP `data:` address of at most {@link PROJECT_LOGO_MAX} characters (the browser makes it 96×96). */
  logo?: string
  /**
   * The repos added beside the project's own in every session of it (Rom: "1 project can have
   * multiple repos"), by their addresses as the hooks name a repository (`github.com/vikejs/vike`):
   * at most {@link PROJECT_REPOS_MAX}, each once, never the project's own. The agent starts in the
   * project's folder; each of these is a copy in the session's folder, as a repo ticked in the launcher is.
   */
  repos?: string[]
}

/** The colours a project's mark is drawn on. */
export const PROJECT_COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#db2777', '#7c3aed', '#0891b2', '#525252'] as const

export type ProjectColor = (typeof PROJECT_COLORS)[number]

/** The colour a project's mark is drawn on: its own, or with none picked one of {@link PROJECT_COLORS}, the same for a project every time. */
export function projectColorOf(project: { id: string; color?: ProjectColor | undefined }): ProjectColor {
  if (project.color !== undefined) return project.color
  let hash = 0
  for (const char of project.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return PROJECT_COLORS[hash % PROJECT_COLORS.length]!
}

/**
 * The colour of each project's mark, by id: its own, or with none picked one of {@link PROJECT_COLORS}
 * no other project has, tried from {@link projectColorOf}'s, in the list's order, so a project added
 * last leaves the others' as they were. Past eight projects, colours come round again.
 */
export function projectColorsOf(projects: readonly { id: string; color?: ProjectColor | undefined }[]): Map<string, ProjectColor> {
  const taken = new Set(projects.flatMap(project => (project.color !== undefined ? [project.color] : [])))
  const colors = new Map<string, ProjectColor>()
  for (const project of projects) {
    if (project.color !== undefined) {
      colors.set(project.id, project.color)
      continue
    }
    const start = PROJECT_COLORS.indexOf(projectColorOf(project))
    const free = PROJECT_COLORS.map((_, at) => PROJECT_COLORS[(start + at) % PROJECT_COLORS.length]!).find(color => !taken.has(color)) ?? projectColorOf(project)
    taken.add(free)
    colors.set(project.id, free)
  }
  return colors
}

/** The letters on a project's mark with no picture: the first letters of its first two words, or its first two letters. */
export function projectInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const letters = words.length >= 2 ? `${[...words[0]!][0]}${[...words[1]!][0]}` : [...(words[0] ?? name)].slice(0, 2).join('')
  return letters.toUpperCase()
}

/** The longest name a project is given. */
export const PROJECT_LABEL_MAX = 60

/** The longest description a project is given. */
export const PROJECT_DESCRIPTION_MAX = 500

/** The longest picture a project keeps, as its `data:` address: 64 KB. */
export const PROJECT_LOGO_MAX = 64 * 1024

/** The most repos a project adds beside its own. */
export const PROJECT_REPOS_MAX = 20

/** A project's name as the person gave it, trimmed: one line of at most {@link PROJECT_LABEL_MAX} characters; undefined for anything else, an empty one too. */
export function projectLabelOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const label = value.trim()
  return label.length > 0 && label.length <= PROJECT_LABEL_MAX && !/[\u0000-\u001f\u007f]/.test(label) ? label : undefined
}

/** What a project is, as the person wrote it, trimmed: at most {@link PROJECT_DESCRIPTION_MAX} characters, its lines kept and no other control character; undefined for anything else, an empty one too. */
export function projectDescriptionOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const description = value.replace(/\r\n?/g, '\n').trim()
  return description.length > 0 && description.length <= PROJECT_DESCRIPTION_MAX && !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(description) ? description : undefined
}

/** Whether `value` is one of {@link PROJECT_COLORS}. */
export function isProjectColor(value: unknown): value is ProjectColor {
  return typeof value === 'string' && (PROJECT_COLORS as readonly string[]).includes(value)
}

/** Whether `value` is a picture a project keeps: a base64 PNG or WebP `data:` address, at most {@link PROJECT_LOGO_MAX} characters. */
export function isProjectLogo(value: unknown): value is string {
  return typeof value === 'string' && value.length <= PROJECT_LOGO_MAX && /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
}

/**
 * The repos a project adds beside its own, as a list keeps them: each a repository's address as
 * the hooks name one (`github.com/vikejs/vike`, lower case), once, at most {@link PROJECT_REPOS_MAX};
 * what is no address is left out.
 */
export function projectReposOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const addresses = value.flatMap(one => (typeof one === 'string' && one === addressOfRemote(`https://${one}`) ? [one] : []))
  return [...new Set(addresses)].slice(0, PROJECT_REPOS_MAX)
}

/** The most projects a list keeps, so a hand-edited file cannot bloat. */
const MOST_PROJECTS = 500

/**
 * projects' (#2394): the projects on this computer's list, in the order they were added. The shell
 * reads it for its sidebar and its routes, and to find a project's folder by its id; the projects
 * module alone writes it. A record that is not one is left out, and of two with one folder the
 * first stays.
 */
export const PROJECTS = defineSetting<ProjectRecord[]>({
  key: 'projects.list',
  scope: 'computer',
  default: [],
  parse: value => {
    if (!Array.isArray(value)) return undefined
    const seen = new Set<string>()
    return value
      .flatMap((item): ProjectRecord[] => {
        if (!isMap(item)) return []
        const { id, path, addedAt, label, description, color, logo, repos } = item
        if (typeof id !== 'string' || !id || typeof path !== 'string' || !path.startsWith('/') || typeof addedAt !== 'string' || seen.has(path)) return []
        seen.add(path)
        const named = projectLabelOf(label)
        const described = projectDescriptionOf(description)
        const added = projectReposOf(repos)
        return [
          {
            id,
            path,
            addedAt,
            ...(named !== undefined ? { label: named } : {}),
            ...(described !== undefined ? { description: described } : {}),
            ...(isProjectColor(color) ? { color } : {}),
            ...(isProjectLogo(logo) ? { logo } : {}),
            ...(added.length > 0 ? { repos: added } : {}),
          },
        ]
      })
      .slice(0, MOST_PROJECTS)
  },
})
