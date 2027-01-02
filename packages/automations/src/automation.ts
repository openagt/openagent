import { mkdir, readdir, readFile, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { HARNESS_SKILL_DIRS } from '@openagt/git-branches'
import { excludeFromGit, type GitRunner } from '@openagt/git'
import { MAX_NAME, OWN_AUTOMATIONS_DIR, OWN_TEXT_MAX, SESSION_SKILLS_DIR, SKILL_FILE, STATE_DIR, isAutomationName } from './names.js'
import { createHash } from 'node:crypto'
import { FOLDER_LITTER, HALF_SAVED, automationOf, automationSkill, frontMatterOf, wellFormed, type NewAutomation } from './automation-file.js'
import type { PackagePlugins } from '@openagt/plugins'
import { readSchedule, skillFile, skillSchedule, whyUnlisted } from './schedule.js'
import { isOnCommit, startRef } from './start-point.js'

/**
 * A person's own automation: a prompt they wrote, saved as a command skill of the project, so it
 * is listed like any skill's automation and the tick treats it as one. The skill's text is the
 * prompt; its front matter makes it an automation (`disable-model-invocation`) and carries the
 * `schedule` the person picked: a pace, a check, or both.
 *
 * Shared with the project, it is a file in the person's folder, in the folder the agent provider
 * that runs automations reads. Like any skill a person writes there, it is no command to a
 * session until it is on the commit a session's copy starts from: the person commits it and brings it
 * there. Kept on this computer alone, it is the same file in the tool's own folder, and a session is
 * handed its text with a prompt that is the automation's name.
 *
 * Saved, it can be shown, saved again with other words under the same name, and removed: only
 * while its file still reads as the tool writes one (`automation-file.ts`).
 */

export type AddRefusal =
  | { ok: false; reason: 'bad-name'; detail: string }
  | { ok: false; reason: 'no-prompt' }
  | { ok: false; reason: 'long-prompt'; detail: string }
  | { ok: false; reason: 'bad-schedule'; detail: string }
  | { ok: false; reason: 'taken'; folder: string }

/**
 * Why an automation cannot be saved as written, or nothing: its name, its prompt, and its
 * schedule by the very reader the tick reads skills with. What the reader reads back has to be
 * what was typed, and the file has to read the same to an agent provider, whose reader ends the
 * front matter at the first three dashes it meets anywhere.
 */
export function automationProblem(automation: NewAutomation): AddRefusal | undefined {
  if (!isAutomationName(automation.name)) return { ok: false, reason: 'bad-name', detail: 'a name is lower-case letters, digits and single or double dashes, and starts with a letter or a digit' }
  if (automation.name.length > MAX_NAME) return { ok: false, reason: 'bad-name', detail: `a name is ${MAX_NAME} characters at most` }
  // A NUL character is no text: a file holds none of it for an agent.
  if (!automation.prompt.replaceAll('\0', '').trim()) return { ok: false, reason: 'no-prompt' }
  const text = automationSkill(automation)
  const read = skillSchedule(automation.name, text, SESSION_SKILLS_DIR)
  const unreadable = read.unreadable[0]
  if (unreadable) return { ok: false, reason: 'bad-schedule', detail: unreadable.reason }
  const back = read.automations[0]
  const when = automation.when === undefined ? undefined : wellFormed(automation.when.trim())
  const waitsFor = automation.waitsFor === undefined ? undefined : wellFormed(automation.waitsFor.trim())
  if (!back || back.when !== when || back.waitsFor !== waitsFor || frontMatterOf(text).includes('---')) return { ok: false, reason: 'bad-schedule', detail: 'it would not read back as typed' }
  return undefined
}

/** Why an automation's prompt is too long to keep on this computer, or nothing: its text travels to each session as one command-line argument, so a longer one could be saved and never listed. */
function tooLongHere(automation: NewAutomation): AddRefusal | undefined {
  const length = automation.prompt.trim().length
  return length > OWN_TEXT_MAX ? { ok: false, reason: 'long-prompt', detail: `the prompt is ${length} characters, and one kept on this computer has ${OWN_TEXT_MAX} at most` } : undefined
}

/** Where an automation's file was written, new or anew, and what whoever asked needs to say about it. */
export interface Written {
  ok: true
  automation: string
  /** The file written, from the repository root. */
  file: string
  /** What a session's copy starts from, as git names it: where a shared automation's file has to get to before its automation can start. */
  startsFrom: string
  /** Whether it is kept on this computer alone: it needs no commit, and its automation can start at once. */
  onThisComputer?: true
  /** What the file says now, as {@link SavedAutomation.version} names it, when it was written anew: what the next save from the same place is held against. */
  version?: string
}

/** A name for what a file says: the same text has the same name, and any change another. */
function versionOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/**
 * Save an automation, shared with the project or kept on this computer alone.
 *
 * Shared, it is a skill file of the project, which the person commits; like any skill, its automation
 * starts no session before the file is on the commit a session's copy starts from. Kept on this
 * computer, it is one file in the tool's own folder, hidden from git like the state: nobody else
 * gets it, nothing is to commit, and a session of it is handed its text.
 *
 * Refused when it cannot be read back as written, and when its name is taken, whatever its
 * capitals: by a skill in any folder an agent provider reads skills from, or by an automation kept on
 * this computer. An automation never replaces either, and on a disk that ignores capitals `Foo` and
 * `foo` are one name. A write that fails leaves no empty folder behind, shared or kept here.
 */
export async function addAutomation(repo: string, automation: NewAutomation, git: GitRunner, opts: { onThisComputer?: boolean; write?: typeof writeFile } = {}): Promise<Written | AddRefusal> {
  const write = opts.write ?? writeFile
  const problem = automationProblem(automation)
  if (problem) return problem
  for (const dir of HARNESS_SKILL_DIRS) {
    const there = (await readdir(join(repo, dir)).catch((): string[] => [])).find(name => name.toLowerCase() === automation.name)
    if (there !== undefined) return { ok: false, reason: 'taken', folder: `${dir}/${there}` }
  }
  const kept = (await readdir(join(repo, OWN_AUTOMATIONS_DIR)).catch((): string[] => [])).find(file => file.toLowerCase() === `${automation.name}.md`)
  if (kept !== undefined) return { ok: false, reason: 'taken', folder: `${OWN_AUTOMATIONS_DIR}/${kept}` }
  const startsFrom = await startRef(repo, git)
  if (opts.onThisComputer) {
    const tooLong = tooLongHere(automation)
    if (tooLong) return tooLong
    const file = `${OWN_AUTOMATIONS_DIR}/${automation.name}.md`
    await mkdir(join(repo, OWN_AUTOMATIONS_DIR), { recursive: true })
    // The tool's folder is hidden from git before anything of a person's is in it; best-effort, as for the state.
    await excludeFromGit(repo, `/${STATE_DIR}`, undefined, git).catch(() => {})
    try {
      await write(join(repo, file), automationSkill(automation), { flag: 'wx' })
    } catch (err) {
      // Another save made it since the look above.
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, reason: 'taken', folder: file }
      // The folder made for the first automation is not left empty behind a write that failed.
      await rmdir(join(repo, OWN_AUTOMATIONS_DIR)).catch(() => {})
      throw err
    }
    return { ok: true, automation: automation.name, file, startsFrom, onThisComputer: true }
  }
  const folder = join(repo, SESSION_SKILLS_DIR, automation.name)
  await mkdir(join(repo, SESSION_SKILLS_DIR), { recursive: true })
  try {
    // Never into a folder that is there: another save may have made it since the look above.
    await mkdir(folder)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, reason: 'taken', folder: `${SESSION_SKILLS_DIR}/${automation.name}` }
    throw err
  }
  try {
    await write(join(folder, SKILL_FILE), automationSkill(automation), { flag: 'wx' })
  } catch (err) {
    await rmdir(folder).catch(() => {})
    throw err
  }
  return { ok: true, automation: automation.name, file: `${SESSION_SKILLS_DIR}/${automation.name}/${SKILL_FILE}`, startsFrom }
}

/** An automation where it is saved: what `show` answers, and what `edit` and `remove` act on. */
export interface SavedAutomation {
  automation: NewAutomation
  /** Its file, from the repository root. */
  file: string
  /** Whether it is kept on this computer alone. */
  onThisComputer?: true
  /** A name for what its file says now: a save may be held against it, so it does not write over a change made since. */
  version: string
}

/** Why a name is no automation the tool rewrites or removes. */
export type NotAnAutomation = { ok: false; reason: 'not-an-automation'; detail: string }

/** Why an automation was not saved again: its file says something else than whoever asked last read. */
export type ChangedSince = { ok: false; reason: 'changed-since'; detail: string }

/**
 * The automation of that name, where it is saved, or why the tool leaves what has the name alone.
 *
 * The tool rewrites and removes only what it wrote, and the schedule says what that is
 * (`editable`): an automation whose file reads as the tool writes one, in the tool's own folder, or
 * alone in a skill folder of the project that is no link. A skill a person or a package wrote, and
 * an automation changed by hand into something the tool does not write, are edited and removed by
 * hand: rewriting one from here would lose what the tool does not write. What the schedule does
 * not list is left alone too, with the schedule's own reason when it has one.
 */
export async function savedAutomation(repo: string, plugins: PackagePlugins, name: string): Promise<SavedAutomation | NotAnAutomation> {
  const none = (detail: string): NotAnAutomation => ({ ok: false, reason: 'not-an-automation', detail })
  const schedule = await readSchedule(repo, plugins)
  const automation = schedule.automations.find(c => c.name === name)
  if (!automation) {
    const unlisted = schedule.unreadable.find(u => u.skill === name)
    if (!unlisted) return none(`the schedule lists nothing named ${name}`)
    return none(whyUnlisted(unlisted))
  }
  if (automation.plugin !== undefined) return none(`${name} is an automation of the ${automation.plugin} plugin's skill, whose files are the plugin's own`)
  const kept = automation.text !== undefined
  const file = kept ? `${OWN_AUTOMATIONS_DIR}/${name}.md` : skillFile(automation)
  // The schedule says the file is the tool's to rewrite; what it holds is read from it now.
  const text = automation.editable ? await readFile(join(repo, file), 'utf8').catch(() => '') : ''
  const written = automation.editable ? automationOf(name, text) : undefined
  if (written) return { automation: written, file, version: versionOf(text), ...(kept ? { onThisComputer: true as const } : {}) }
  return none(kept ? `${file} is a link, or was changed by hand since it was saved: edit or delete the file itself` : `${dirname(file)} is a skill of the project, or an automation changed by hand since it was saved: edit or delete its files yourself`)
}

/** An automation as `show` says it: what its file says, the file, its version, and whether it is kept on this computer alone. */
export type ShownAutomation = NewAutomation & { file: string; version: string; onThisComputer?: true }

/** The automation of that name as `show` says it, or why the tool leaves what has the name alone ({@link savedAutomation}). */
export async function shownAutomation(repo: string, plugins: PackagePlugins, name: string): Promise<ShownAutomation | NotAnAutomation> {
  const found = await savedAutomation(repo, plugins, name)
  if ('reason' in found) return found
  return { ...found.automation, file: found.file, version: found.version, ...(found.onThisComputer ? { onThisComputer: true as const } : {}) }
}

/** Why an automation was not saved, shown or removed, as one line for a person. */
export function whyRefused(outcome: AddRefusal | NotAnAutomation | ChangedSince): string {
  if (outcome.reason === 'taken') return `that name is taken: ${outcome.folder}`
  if (outcome.reason === 'no-prompt') return 'the prompt is empty'
  if (outcome.reason === 'bad-schedule') return `it cannot run as written: ${outcome.detail}`
  return outcome.detail
}

/** What `edit` changes of an automation: a part given takes the place of the file's, `null` removes a part, and a part left out stays as the file says it. */
export interface AutomationChange {
  prompt?: string | undefined
  every?: string | null | undefined
  when?: string | null | undefined
  waitsFor?: string | null | undefined
}

/**
 * Save an automation again under its name, with a new prompt or a new schedule: its file is
 * written anew, where it is, with what was given in place of what it said and the rest as it
 * was. What a check waits for goes out with the check, unless it is given too. Its name stays,
 * and a session is counted by the name, so its past sessions, its switch and a person's other picks for
 * it stay its own.
 *
 * A shared one is a file of the project: the change is the person's to commit, and a session reads
 * the prompt from the commit its copy starts from, so it is told the new words only once the
 * change is there, while the tick reads the new pace and the new check from the person's folder
 * at once. One kept on this computer has only its file: the next tick reads all of it.
 *
 * Refused for a name that is no automation the tool wrote ({@link savedAutomation}), and for what
 * could not be saved new either ({@link automationProblem}, the length of a text kept here). With
 * `was`, the version whoever asks last read, it is refused too when the file says something else
 * by now: a form opened a while ago does not write over a change made to the file by hand since.
 */
export async function editAutomation(repo: string, plugins: PackagePlugins, name: string, change: AutomationChange, git: GitRunner, opts: { write?: typeof writeFile; was?: string } = {}): Promise<Written | AddRefusal | NotAnAutomation | ChangedSince> {
  const found = await savedAutomation(repo, plugins, name)
  if ('reason' in found) return found
  if (opts.was !== undefined && opts.was !== found.version) return { ok: false, reason: 'changed-since', detail: `${found.file} was changed since it was opened here: open it again to see what it says now` }
  const was = found.automation
  const every = change.every === undefined ? was.every : (change.every ?? undefined)
  const when = change.when === undefined ? was.when : (change.when ?? undefined)
  const waitsFor = change.waitsFor === undefined ? (when === undefined ? undefined : was.waitsFor) : (change.waitsFor ?? undefined)
  const automation: NewAutomation = { name, prompt: change.prompt ?? was.prompt, ...(every !== undefined ? { every } : {}), ...(when !== undefined ? { when } : {}), ...(waitsFor !== undefined ? { waitsFor } : {}) }
  const problem = automationProblem(automation)
  if (problem) return problem
  const tooLong = found.onThisComputer ? tooLongHere(automation) : undefined
  if (tooLong) return tooLong
  // Written beside the file and moved over it: a write that fails midway leaves the automation as it was, not a cut file.
  const path = join(repo, found.file)
  const text = automationSkill(automation)
  try {
    await (opts.write ?? writeFile)(`${path}.new`, text)
    await rename(`${path}.new`, path)
  } catch (err) {
    await unlink(`${path}.new`).catch(() => {})
    throw err
  }
  return { ok: true, automation: name, file: found.file, startsFrom: await startRef(repo, git), version: versionOf(text), ...(found.onThisComputer ? { onThisComputer: true as const } : {}) }
}

/** What removing an automation did, and what whoever asked needs to say about it. */
export type Removed = { ok: true; automation: string; /** The file that was deleted, from the repository root. */ file: string } & (
  | {
      /** Kept on this computer alone: it was in no git, and nothing of it is left anywhere. */
      onThisComputer: true
    }
  | {
      /**
       * What git still holds of a shared one's file: `committed`, the file is in a commit, so the
       * deletion is a change of the person's to commit and git can bring the file back; `staged`,
       * it was added to the index and never committed, so a commit made now would still add it;
       * `nothing`, git never knew the file, and it cannot be brought back; `unknown`, git could
       * not be asked.
       */
      git: 'committed' | 'staged' | 'nothing' | 'unknown'
      /** What a session's copy starts from, as git names it: until the deletion is there, everyone else who has the project keeps the automation. */
      startsFrom: string
    }
)

/**
 * Remove an automation: its file is deleted, and the folder that held it alone, with what a file
 * manager left beside it. Nothing is committed, and nothing git holds is changed: the deletion of
 * a shared one is a change of the person's where the file is in a commit, and everyone else keeps
 * the automation until the deletion reaches them. What was never committed, a shared one's file or
 * its last changes, and all of one kept on this computer, cannot be brought back. The records of
 * its past sessions stay.
 *
 * Refused for a name that is no automation the tool wrote ({@link savedAutomation}).
 */
export async function removeAutomation(repo: string, plugins: PackagePlugins, name: string, git: GitRunner): Promise<Removed | NotAnAutomation> {
  const found = await savedAutomation(repo, plugins, name)
  if ('reason' in found) return found
  if (found.onThisComputer) {
    await unlink(join(repo, found.file))
    // The folder made for the first automation goes with the last one.
    await rmdir(join(repo, OWN_AUTOMATIONS_DIR)).catch(() => {})
    return { ok: true, automation: name, file: found.file, onThisComputer: true }
  }
  // Git is asked about the file where it really is: the skills folder may be a link to another one.
  const folder = join(await realpath(join(repo, SESSION_SKILLS_DIR)), name)
  await unlink(join(folder, SKILL_FILE))
  for (const left of [FOLDER_LITTER, HALF_SAVED]) await unlink(join(folder, left)).catch(() => {})
  await rmdir(folder).catch(() => {})
  // One line for the one file, its first letter what the index holds: `A` for a file added and never committed.
  const held = await git(['status', '--porcelain', '--', join(folder, SKILL_FILE)], repo).catch(() => undefined)
  return { ok: true, automation: name, file: found.file, git: held === undefined ? 'unknown' : held.trim() === '' ? 'nothing' : held.startsWith('A') ? 'staged' : 'committed', startsFrom: await startRef(repo, git) }
}

/**
 * What git holds of a shared automation's file, as `status` says it: whether git has
 * it at all (a file never added is `untracked`: removing it takes it from nobody else), and, when
 * it is not at `ref`, where a session's copy starts as this clone last saw it, that start point
 * (`notOn`): a session of it would start nothing. Nothing is fetched; a commit that cannot be read
 * says nothing.
 */
export async function sharedInGit(repo: string, name: string, ref: string, git: GitRunner): Promise<{ untracked?: true; notOn?: string }> {
  // Git is asked about the file where it really is: the skills folder may be a link to another one.
  const file = join(await realpath(join(repo, SESSION_SKILLS_DIR)), name, SKILL_FILE)
  const untracked = (await git(['ls-files', '--', file], repo).catch(() => 'unknown')).trim() === ''
  const there = (await isOnCommit(repo, ref, `${SESSION_SKILLS_DIR}/${name}/${SKILL_FILE}`, git)) ?? true
  return { ...(untracked ? { untracked: true as const } : {}), ...(there ? {} : { notOn: ref }) }
}
