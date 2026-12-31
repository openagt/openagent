import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { defineSetting, type ProjectRef, type Settings } from '@openagt/plugins'
import { installedPicksOf, isSkillName } from '@openagt/sessions'
import type { GitRunner } from '@openagt/git'
import { foldersOf } from '@openagt/local-data'
import { fetchSkillFolder, MAX_SKILL_BYTES, MAX_SKILL_FILES, type FetchedFolder } from './fetch-skill.js'
import { frontMatter } from './project-skills.js'

/**
 * The skills installed on this computer (#2847, Rom's design): a skill added once, in
 * Settings › Skills, from the address of its `SKILL.md` or its folder on GitHub, or pasted, which
 * every run of every project can get without the project keeping it. Installing asks whether it
 * applies to every agent by default (`on`); a project can differ (#3062), and a profile, then a
 * session, turn each on or off over that (`SkillsOptions.installed`). The list is a setting of the
 * computer's; each skill's files are a folder in the computer's own OpenAgent folder, which
 * `linkSkills` links into a run where it works, as it links the modules' skills. A copy changes
 * only when the person updates it: a push to where it came from changes no run unseen. Updating one
 * whose address names a commit brings the repository's default branch, which it follows from then
 * on (#2920).
 */

/** A skill installed on this computer. */
export interface InstalledSkill {
  /** What a coding agent lists it by: its `SKILL.md`'s `name`, and its folder's. */
  name: string
  /** Its `SKILL.md`'s `description`: the line an agent reads to decide when to use it. */
  description: string
  /** Every run gets it unless its project, its profile or its session turns it off (`true`); none does unless one turns it on (`false`). */
  on: boolean
  /** Where it was copied from, and the commit it was copied at; none for one pasted. */
  source?: { address: string; commit: string }
  /** When it was installed, or last changed by an update, ISO: an update that brought the same files keeps it. */
  at: string
}

/** The skills installed on this computer, by name. */
export const INSTALLED_SKILLS = defineSetting<InstalledSkill[]>({
  key: 'skills.installed',
  scope: 'computer',
  default: [],
  parse: value => (Array.isArray(value) ? value.flatMap(item => installedSkillOf(item) ?? []) : undefined),
})

function installedSkillOf(value: unknown): InstalledSkill | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { name, description, on, source, at } = value as Record<string, unknown>
  if (!isSkillName(name) || typeof description !== 'string' || typeof on !== 'boolean' || typeof at !== 'string') return undefined
  const from = typeof source === 'object' && source !== null ? (source as Record<string, unknown>) : undefined
  const kept = from && typeof from['address'] === 'string' && typeof from['commit'] === 'string' ? { address: from['address'], commit: from['commit'] } : undefined
  return { name, description, on, ...(kept ? { source: kept } : {}), at }
}

/** The installed skills a project has the other way than every project does (#3062), by name: `true` on, `false` off. One it does not name follows {@link InstalledSkill.on}. */
export const PROJECT_SWITCHES = defineSetting<Record<string, boolean>>({ key: 'skills.on', scope: 'project', default: {}, parse: installedPicksOf })

/** An installed skill as a project has it. */
export interface ProjectInstalledSkill extends InstalledSkill {
  /** Whether every project has it on: the project differs where its own `on` says otherwise. */
  everywhere: boolean
}

/** The skills installed on this computer as `project` has them, its own switches over each one's; with no project, as every project has them. */
export async function installedIn(project: ProjectRef | undefined, settings: Settings): Promise<ProjectInstalledSkill[]> {
  const installed = await settings.get(INSTALLED_SKILLS)
  const own = project ? await settings.get(PROJECT_SWITCHES, project) : {}
  return installed.map(skill => ({ ...skill, on: own[skill.name] ?? skill.on, everywhere: skill.on }))
}

/** Where the installed skills' folders are: `skills` in the computer's own OpenAgent folder (`~/.openagent-computer`). */
export function installedSkillsFolder(env: NodeJS.ProcessEnv = process.env): string {
  return join(foldersOf(env).computer, 'skills')
}

/** The installed skills a run gets: each one its pick names on, and each it does not name that is on by default. */
export function installedInForce(installed: readonly InstalledSkill[], picks: Record<string, boolean> | undefined): InstalledSkill[] {
  return installed.filter(skill => installedPicksOf(picks)?.[skill.name] ?? skill.on)
}

/** What installing answered: the skill as it is now installed, or in words why not. */
export type Installed = { ok: true; skill: InstalledSkill } | { ok: false; error: string }

/** What updating answered: the skill as it is now, whether its files changed, and the branch, tag or commit they are from (`main`); or in words why not. */
export type Updated = { ok: true; skill: InstalledSkill; changed: boolean; ref: string } | { ok: false; error: string }

/** How a skill is installed: from an address, or its `SKILL.md` pasted; and whether every run gets it by default. */
export type InstallAsk = ({ address: string } | { text: string }) & { on: boolean }

/** What installing needs besides what is asked: the settings, the folder, git, and the names OpenAgent's own skills have. */
export interface InstallDeps {
  settings: Settings
  /** Git as it reaches the address's host, with the computer's account there when it has one. */
  git: GitRunner
  /** The names of OpenAgent's own skills, which no installed skill takes. */
  reserved: readonly string[]
  folder?: string
  now?: () => Date
}

/**
 * Install a skill: its folder fetched from the address (or its `SKILL.md` written from the text),
 * its name and description read off that `SKILL.md`, then kept beside the others under its name.
 * Refused for a name OpenAgent's own skill has, and for one already installed: an install never
 * replaces one in silence.
 */
export async function installSkill(ask: InstallAsk, deps: InstallDeps): Promise<Installed> {
  const folder = deps.folder ?? installedSkillsFolder()
  return staged(folder, async stage => {
    const from = 'address' in ask ? await fetchSkillFolder(ask.address, stage, deps.git) : await pasted(ask.text, stage)
    const read = await readStaged(from, deps.reserved)
    if (!read.ok) return read
    const installed = await deps.settings.get(INSTALLED_SKILLS)
    if (installed.some(skill => skill.name === read.name)) return { ok: false, error: `A skill named ${read.name} is installed already: update it, or remove it first.` }
    const skill: InstalledSkill = { name: read.name, description: read.description, on: ask.on, ...(from.source ? { source: { address: from.source.address, commit: from.source.commit } } : {}), at: (deps.now ?? (() => new Date()))().toISOString() }
    await putInPlace(from.dir, join(folder, skill.name))
    await deps.settings.set(INSTALLED_SKILLS, [...(await deps.settings.get(INSTALLED_SKILLS)).filter(one => one.name !== skill.name), skill])
    return { ok: true, skill }
  })
}

/**
 * Update an installed skill from where it was copied: fetched again, as the address names it now,
 * or, where it names a commit, from the repository's default branch, whose address it keeps from
 * then on. Its time moves only where its files changed. One pasted has nowhere to update from.
 */
export async function updateSkill(name: string, deps: InstallDeps): Promise<Updated> {
  const folder = deps.folder ?? installedSkillsFolder()
  return staged(folder, async stage => {
    // Read here, once no other install or update is at work: what an update before this one brought is what this one starts from.
    const skill = (await deps.settings.get(INSTALLED_SKILLS)).find(one => one.name === name)
    if (!skill) return { ok: false, error: `No skill named ${name} is installed.` }
    if (!skill.source) return { ok: false, error: `${name} was pasted: it has nowhere to update from. Remove it, and paste it again.` }
    const from = await fetchSkillFolder(skill.source.address, stage, deps.git, { latest: true })
    const { source } = from
    const read = await readStaged(from, deps.reserved)
    if (!read.ok) return read
    if (read.name !== name) return { ok: false, error: `${source.address} names the skill ${read.name} now, not ${name}: remove ${name}, and install ${read.name}.` }
    // A copy edited by hand, or lost, counts as changed: it is put back.
    const changed = !(await sameFiles(from.dir, join(folder, name)))
    const updated: InstalledSkill = { ...skill, description: read.description, source: { address: source.address, commit: source.commit }, at: changed ? (deps.now ?? (() => new Date()))().toISOString() : skill.at }
    if (changed) await putInPlace(from.dir, join(folder, name))
    await deps.settings.set(INSTALLED_SKILLS, (await deps.settings.get(INSTALLED_SKILLS)).map(one => (one.name === name ? updated : one)))
    return { ok: true, skill: updated, changed, ref: source.ref }
  })
}

/** Remove an installed skill: off the list, its folder gone. A run that has it linked keeps a link to nothing. */
export async function removeSkill(name: string, deps: Pick<InstallDeps, 'settings' | 'folder'>): Promise<void> {
  await deps.settings.set(INSTALLED_SKILLS, (await deps.settings.get(INSTALLED_SKILLS)).filter(one => one.name !== name))
  if (isSkillName(name)) await rm(join(deps.folder ?? installedSkillsFolder(), name), { recursive: true, force: true })
}

/**
 * Switch whether runs get an installed skill by default: `project`'s, else those of every project
 * that has no switch of its own. A project switched to what every project has follows it again.
 */
export async function switchSkill(name: string, on: boolean, settings: Settings, project?: ProjectRef): Promise<{ ok: true } | { ok: false; error: string }> {
  const installed = await settings.get(INSTALLED_SKILLS)
  const skill = installed.find(one => one.name === name)
  if (!skill) return { ok: false, error: `No skill named ${name} is installed.` }
  if (project) {
    const { [name]: _was, ...others } = await settings.get(PROJECT_SWITCHES, project)
    await settings.set(PROJECT_SWITCHES, on === skill.on ? others : { ...others, [name]: on }, project)
    return { ok: true }
  }
  await settings.set(INSTALLED_SKILLS, installed.map(one => (one.name === name ? { ...one, on } : one)))
  return { ok: true }
}

/** The installs and updates at work in each folder of installed skills: the last one, which the next waits for. */
const atWork = new Map<string, Promise<unknown>>()

/**
 * `work` in a folder of its own beside the installed skills, which it may leave anything in: gone
 * after. What it throws is said as the answer. One at a time in a folder: two updates of one skill
 * at once would each put its files, and the second, finding them brought already, would write back
 * the time the skill had before the first.
 */
async function staged<Answer extends Installed | Updated>(folder: string, work: (stage: string) => Promise<Answer>): Promise<Answer | { ok: false; error: string }> {
  const answer = (atWork.get(folder) ?? Promise.resolve()).then(async () => {
    await mkdir(folder, { recursive: true })
    // A name no skill can have (`isSkillName`): never taken for one.
    const stage = await mkdtemp(join(folder, '.install-'))
    try {
      return await work(stage)
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) }
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  })
  // What it throws (the folder cannot be made) is its caller's to hear, never the next one's.
  const settled = answer.catch(() => undefined)
  atWork.set(folder, settled)
  void settled.then(() => {
    if (atWork.get(folder) === settled) atWork.delete(folder)
  })
  return answer
}

/** A pasted `SKILL.md`, written into a folder of its own in the stage. */
async function pasted(text: string, stage: string): Promise<FetchedFolder> {
  if (!text.trim()) throw new Error('Paste the text of a SKILL.md.')
  const dir = join(stage, 'pasted')
  await mkdir(dir)
  await writeFile(join(dir, 'SKILL.md'), text.endsWith('\n') ? text : `${text}\n`)
  return { dir }
}

/** A staged skill's name and description, as its `SKILL.md` says them; in words why it is no skill to install. */
async function readStaged(from: FetchedFolder, reserved: readonly string[]): Promise<{ ok: true; name: string; description: string } | { ok: false; error: string }> {
  const text = await readFile(join(from.dir, 'SKILL.md'), 'utf8').catch(() => undefined)
  if (text === undefined) return { ok: false, error: 'There is no SKILL.md there.' }
  const front = frontMatter(text)
  // The folder's name where the text names none: the name a coding agent lists the skill by. Pasted, it has no folder of its own.
  const name = front['name'] ?? from.named
  if (name === undefined) return { ok: false, error: 'The SKILL.md names no skill: start it with its front matter, a name and a description between two lines of ---.' }
  if (!isSkillName(name)) return { ok: false, error: `The SKILL.md names no skill: its name, ${JSON.stringify(name)}, is not lowercase letters, digits and dashes.` }
  const description = typeof front['description'] === 'string' ? front['description'].trim() : ''
  if (!description) return { ok: false, error: `${name} has no description in its SKILL.md: a coding agent reads it to know when to use the skill.` }
  if (reserved.includes(name)) return { ok: false, error: `${name} is the name of one of OpenAgent's own skills: an installed skill never takes its place.` }
  const size = await folderSize(from.dir)
  if (size.files > MAX_SKILL_FILES || size.bytes > MAX_SKILL_BYTES) return { ok: false, error: `${name}'s folder holds ${size.files} files, ${Math.ceil(size.bytes / 1024)} KB: a skill holds at most ${MAX_SKILL_FILES} files, ${MAX_SKILL_BYTES / 1024 / 1024} MB.` }
  return { ok: true, name, description }
}

/** How many files a folder holds, and how many bytes, everything under it counted. */
async function folderSize(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0
  let bytes = 0
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    files += 1
    bytes += (await lstat(join(entry.parentPath, entry.name))).size
  }
  return { files, bytes }
}

/** Whether two folders hold the same files, byte for byte: links left out, as {@link putInPlace} leaves them out. */
async function sameFiles(one: string, other: string): Promise<boolean> {
  const [these, those] = await Promise.all([filesIn(one), filesIn(other)])
  if (these === undefined || those === undefined || these.length !== those.length || these.some((path, index) => path !== those[index])) return false
  for (const path of these) {
    const [mine, theirs] = await Promise.all([readFile(join(one, path)), readFile(join(other, path))])
    if (!mine.equals(theirs)) return false
  }
  return true
}

/** The files under a folder, by their paths in it, sorted; none where it is not there. */
async function filesIn(dir: string): Promise<string[] | undefined> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => undefined)
  return entries?.filter(entry => entry.isFile()).map(entry => relative(dir, join(entry.parentPath, entry.name))).sort()
}

/** `from` put at `to`, in place of what was there: copied beside it first, links left out, so a run never finds it half written. */
async function putInPlace(from: string, to: string): Promise<void> {
  const next = `${to}.next`
  const old = `${to}.old`
  await rm(next, { recursive: true, force: true })
  // A link in a skill's folder could lead anywhere on this computer: only its files are kept.
  await cp(from, next, { recursive: true, filter: async source => !(await lstat(source)).isSymbolicLink() })
  await rm(old, { recursive: true, force: true })
  await rename(to, old).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  await rename(next, to)
  await rm(old, { recursive: true, force: true })
}
