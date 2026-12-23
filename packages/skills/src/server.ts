import { nodeGitRunner, originGit, originMainRefreshing, OWN_SKILL } from '@openagt/git-branches'
import { PICKED_PROFILE, PROFILES, isSkillName, profileOf, type PluginsOptions, type Profile, type SkillsOptions } from '@openagt/hooks'
import { act, read, type RpcHost } from '@openagt/hooks/rpc'
import { parseSkillAddress } from './fetch-skill.js'
import { INSTALLED_SKILLS, installedIn, installSkill as install, removeSkill as remove, switchSkill as switchOn, updateSkill as update, type Installed, type InstalledSkill, type ProjectInstalledSkill, type Updated } from './installed.js'
import { projectSkillNames } from './left-out.js'
import { skillsOn, startBranch } from './on-branch.js'
import { readProjectSkills } from './project-skills.js'
import { standingOf, type SkillStanding } from './standing.js'

// skills' server part (`@openagt/hooks/rpc`), in the project it is called in: what Settings ›
// Skills and a project's own Skills tab list and do, what the gear's Skills line under the message
// box picks from, and the commands the box offers. It installs skills on the computer (#2847), never
// in a project: a project's own skills it only reads.

export type { Installed, InstalledSkill, ProjectInstalledSkill, Updated } from './installed.js'
export type { SkillStanding } from './standing.js'

/**
 * The names of the project's own skills, as a run started now gets them: the ones on the branch runs
 * start from, as this clone has it. Settings › Skills asks it of every project at once, for the
 * installed skills a project's own take the place of, so it waits on no network.
 */
export const projectSkills = read(async (host: RpcHost, _input: object): Promise<{ names: string[] }> => ({ names: await projectSkillNames(host.root, undefined, (await startBranch(host.root))?.ref) }))

/** A plugin a session can go without. */
export interface PluginChoice {
  /** The plugin, by its module's name: what a session goes without. */
  name: string
  /** Its name as a person reads it. */
  label: string
  /** The skills it gives the project's runs, by name; none for one that gives them steps alone. */
  skills: string[]
}

/** An installed skill, as the Skills line picks from it: its name, and whether the project's runs get it by default. */
export interface InstalledChoice {
  name: string
  on: boolean
}

/** What the Skills line picks from, and what a run gets where it picks nothing. */
export interface SkillChoices {
  /** The skills the project's runs get from its core modules, which no session goes without: github's, on GitHub. */
  core: string[]
  /** The plugins on in the project that give its runs a skill or a step, in the distribution's order. */
  plugins: PluginChoice[]
  /** The project's own skills, by name, as a run's checkout has them; none with no project. */
  project: string[]
  /** The skills installed on the computer, each with its default in the project. */
  installed: InstalledChoice[]
  /** What the profile in force has of the skills: the one named, else the one picked for every next run, else Default. */
  profile: { without?: string[]; project?: SkillsOptions['project']; installed?: SkillsOptions['installed'] }
}

/**
 * The ref a new session gets, refreshed as the project's folder notice refreshes it; while it was
 * refreshed lately, as this clone has it now, the next refresh going on behind the answer
 * (`originMainRefreshing`): a switch between sessions waits on no network for it.
 */
async function launcherMain(host: RpcHost): Promise<string | undefined> {
  const origin = await originGit(host.root, remote => host.gitAccess(remote))
  const ref = await originMainRefreshing(host.root, { origin })
  return ref === undefined ? undefined : `refs/remotes/${ref}`
}

/**
 * What a session in the project picks from in the Skills line: the plugins on there that give its
 * runs something, the core modules' skills, and the project's own skills; with no project (a
 * session with none), the plugins every project has; with `every` (a profile's
 * editor, for any project), every plugin that gives runs something, off or on. And what the
 * profile in force has of them: `profile`, the one a session's record names, else the one picked
 * for every next run on this computer, else Default.
 */
export const skillChoices = read(async (host: RpcHost, input: { profile?: string; every?: boolean }): Promise<SkillChoices> => {
  const project = await host.project()
  const [modules, own, saved, picked, installed] = await Promise.all([
    host.modulesOn({ every: input.every === true }),
    project ? launcherMain(host).then(ref => projectSkillNames(host.root, undefined, ref)) : [],
    host.settings.get(PROFILES).catch((): Profile[] => []),
    host.settings.get(PICKED_PROFILE).catch(() => undefined),
    installedIn(project, host.settings).catch((): ProjectInstalledSkill[] => []),
  ])
  const options = profileOf(saved, typeof input.profile === 'string' ? input.profile : picked).options
  const without: PluginsOptions['without'] = options.plugins?.without
  const projectPick = options.skills?.project
  const installedPick = options.skills?.installed
  return {
    core: modules.filter(module => !module.plugin).flatMap(module => module.skills),
    plugins: modules.filter(module => module.plugin && (module.skills.length > 0 || module.steps)).map(module => ({ name: module.name, label: module.label, skills: module.skills })),
    project: own,
    installed: installed.map(({ name, on }) => ({ name, on })),
    profile: { ...(without !== undefined ? { without } : {}), ...(projectPick !== undefined ? { project: projectPick } : {}), ...(installedPick !== undefined ? { installed: installedPick } : {}) },
  }
})

/** An installed skill, as every project has it, and the projects that differ (#3062). */
export interface ListedSkill extends InstalledSkill {
  /** The projects that have it the other way, by their ids. */
  differs: string[]
}

/** The skills installed on the computer, as Settings › Skills lists them. */
export const installedSkills = read(async (host: RpcHost, _input: object): Promise<{ skills: ListedSkill[] }> => {
  const [installed, projects] = await Promise.all([host.settings.get(INSTALLED_SKILLS), host.projects()])
  const there = await Promise.all(projects.map(async project => ({ id: project.id, skills: await installedIn(project, host.settings).catch(() => []) })))
  const differs = (name: string): string[] => there.filter(({ skills }) => skills.some(skill => skill.name === name && skill.on !== skill.everywhere)).map(({ id }) => id)
  return { skills: installed.map(skill => ({ ...skill, differs: differs(skill.name) })) }
})

/** The skills installed on the computer as the project the call is in has them: what its Skills tab lists. */
export const projectInstalled = read(async (host: RpcHost, _input: object): Promise<{ skills: ProjectInstalledSkill[] }> => ({ skills: await installedIn(await host.project(), host.settings) }))

/** The names no installed skill takes: every module's skill, on or off, and the branches skill every checkout has. */
async function reservedNames(host: RpcHost): Promise<string[]> {
  return [OWN_SKILL.name, ...(await host.modulesOn({ every: true })).flatMap(module => module.skills)]
}

/** Git as it reaches `address`'s repository: with the computer's account there when it has one, and never asking a person for a password. */
async function gitFor(host: RpcHost, address: string) {
  const repo = parseSkillAddress(address)?.repo
  const access = repo !== undefined ? await host.gitAccess(repo).catch(() => undefined) : undefined
  return nodeGitRunner({ ...access?.env, GIT_TERMINAL_PROMPT: '0' })
}

/** How long where a skill's commit stands is kept: GitHub is asked no more often, however many pages show it. */
const STANDING_MS = 10 * 60_000
/** Where each installed commit stands, by its address and itself, so an Update that brings another commit is read anew. */
const standings = new Map<string, { until: number; answer: Promise<SkillStanding | null> }>()

/** Where an installed skill's commit stands on the branch its Update follows, kept ten minutes; null for one pasted, and where GitHub cannot be read, which is asked again the next time. */
export const skillStanding = read(async (host: RpcHost, { name }: { name?: unknown }): Promise<SkillStanding | null> => {
  const source = (await host.settings.get(INSTALLED_SKILLS)).find(one => one.name === name)?.source
  if (!source) return null
  const now = Date.now()
  for (const [of, { until }] of standings) if (until <= now) standings.delete(of)
  const key = `${source.address} ${source.commit}`
  const kept = standings.get(key)
  if (kept) return kept.answer
  const answer = gitFor(host, source.address).then(git => standingOf(source, git)).then(standing => standing ?? null, () => null)
  standings.set(key, { until: now + STANDING_MS, answer })
  const standing = await answer
  if (standing === null) standings.delete(key)
  return standing
})

/** The most a pasted `SKILL.md` may be, as the call's JSON: a long skill's text, never a payload. */
const MAX_PASTED = 256 * 1024

/**
 * Install a skill on the computer, from the address of its `SKILL.md` or its folder on GitHub, or
 * its `SKILL.md` pasted, every run getting it by default or none (`on`), as the person answered.
 */
export const installSkill = act(
  async (host: RpcHost, input: { address?: unknown; text?: unknown; on?: unknown }): Promise<Installed> => {
    if (typeof input.on !== 'boolean') return { ok: false, error: 'Say whether every agent gets the skill by default.' }
    const ask = typeof input.address === 'string' ? { address: input.address, on: input.on } : typeof input.text === 'string' ? { text: input.text, on: input.on } : undefined
    if (!ask) return { ok: false, error: 'Give the address of a skill on GitHub, or paste its SKILL.md.' }
    return install(ask, { settings: host.settings, git: await gitFor(host, 'address' in ask ? ask.address : ''), reserved: await reservedNames(host) })
  },
  { maxInput: MAX_PASTED },
)

/** Update an installed skill from the address it was installed from, as that address names it now, or from its default branch where it names a commit. */
export const updateSkill = act(async (host: RpcHost, { name }: { name?: unknown }): Promise<Updated> => {
  if (!isSkillName(name)) return { ok: false, error: 'Skills are named by their names.' }
  const skill = (await host.settings.get(INSTALLED_SKILLS)).find(one => one.name === name)
  return update(name, { settings: host.settings, git: await gitFor(host, skill?.source?.address ?? ''), reserved: await reservedNames(host) })
})

/** Remove an installed skill from the computer. */
export const removeSkill = act(async (host: RpcHost, { name }: { name?: unknown }): Promise<{ ok: true } | { ok: false; error: string }> => {
  if (!isSkillName(name)) return { ok: false, error: 'Skills are named by their names.' }
  await remove(name, { settings: host.settings })
  return { ok: true }
})

/** Switch whether runs get an installed skill by default: those of the project the call is in, or with none, of every project that has no switch of its own. */
export const switchSkill = act(async (host: RpcHost, { name, on }: { name?: unknown; on?: unknown }): Promise<{ ok: true } | { ok: false; error: string }> => {
  if (!isSkillName(name) || typeof on !== 'boolean') return { ok: false, error: 'Name an installed skill, and say on or off.' }
  return switchOn(name, on, host.settings, await host.project())
})

/** A project's command skill: what is typed after the slash, what it does, and the branch it has yet to reach when a run started now would not have it. */
export interface ProjectCommand {
  name: string
  description?: string
  waiting?: string
}

/** The command skills available to a new session, read from origin's main when there is one. */
export const commands = read(async (host: RpcHost, _input: object): Promise<ProjectCommand[]> => {
  if (!(await host.project())) return []
  const ref = await launcherMain(host)
  const skills = await readProjectSkills(host.root, ref)
  const listed = skills.filter(skill => skill.command).map(({ name, description }): ProjectCommand => ({ name, ...(description !== undefined ? { description } : {}) }))
  if (ref !== undefined || listed.length === 0) return listed
  const start = await startBranch(host.root)
  if (!start) return listed
  const on = await skillsOn(host.root, start.ref)
  return listed.map(command => (on.has(command.name) ? command : { ...command, waiting: start.name }))
})
