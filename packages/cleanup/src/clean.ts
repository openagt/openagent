import { mkdir, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { isPidAlive } from '@openagt/agent-driver'
import { sessionsHome, type Store } from '@openagt/local-data'
import type { Plugins, ProjectRef, Settings } from '@openagt/plugins'
import { listSessions, lockHolder, sessionsOf, type SessionCard } from '@openagt/sessions'
import { listSessionFolders, worktreeDirEntries } from '@openagt/sessions/folder'
import { prunePnpm, sizesOf, writtenSince } from './commands.js'
import { changeHistory, readHistory } from './history.js'
import { inUse } from './in-use.js'
import { rebuildableIn } from './rebuildable.js'
import { ENTIRE, ENTIRE_MONTHS, MONTH_DAYS, REBUILDABLE, REBUILDABLE_DAYS, WHOLE, WHOLE_MONTHS } from './settings.js'

/**
 * A clean-up of this computer's session folders (#3322): what sessions installed and built stays in them for as long as
 * they do, and a session with no project keeps its folder forever.
 *
 * - **Build folders** (on): of a session not used for 14 days, or as many as a person sets, what an install or a
 *   build makes again (`rebuildable.ts`). Nothing anyone made is lost.
 * - **Session folders** (off until a person switches it on): of a session that ended and was not used for as many months as
 *   they set, its folder, with work that was not pushed. Its record stays.
 * - **Entire sessions** (off until a person switches it on): the same, its record too, so its page and its logs are gone.
 *
 * A session is used while a process works on it, and until its last turn ended; one with no record, until the last file
 * was written in its folder. A folder anything on this computer uses
 * (`in-use.ts`) is left for the next clean-up, as is one whose files were written since.
 *
 * What goes is first moved, in one step, into a folder of Cleanup's own beside the sessions' folders, then deleted: a
 * session that goes on at that very moment finds it whole or not at all. What a clean-up cut short left there goes
 * with the next one.
 */

const DAY_MS = 24 * 60 * 60_000

/** Less than this is not worth an install or a build: a folder of links to the project's `node_modules`, a small `dist`. */
const LEAST_BYTES = 1024 * 1024

/** Where what is being deleted is moved, beside the sessions' folders: a hidden name, which is no session's. */
const GOING = '.cleanup'

/** What a clean-up works with: the dashboard's word, as its server part and its lifecycle have it. */
export interface CleanHost {
  readonly settings: Settings
  readonly plugins: Plugins
  projects(): Promise<ProjectRef[]>
}

/** What a test stands in for. */
export interface CleanDeps {
  now?: () => Date
  store?: Store
  /** Whether a process uses one of the folders ({@link inUse}). */
  inUse?: (folders: readonly string[]) => Promise<boolean>
  /** Clean pnpm's store ({@link prunePnpm}). */
  prune?: () => Promise<void>
  isAlive?: (pid: number) => boolean
  /** Aborted when OpenAgent stops, or Cleanup is switched off: the clean-up ends with the session it is at. */
  signal?: AbortSignal
}

/** A session OpenAgent has a record of, or one with a folder on this computer. */
interface Session {
  id: string
  project?: ProjectRef
  /** Its record; none for a folder OpenAgent has no record of. */
  card?: SessionCard
  /** Its checkout of its project, and its session's folder: what it worked in, its copies of repos, its scratch folder. None once they were deleted. */
  folders: string[]
}

const OVER = new Set(['done', 'stopped', 'failed'])

/** When a session was last used, by its record: its last turn's end, or its start. */
function lastTurn(card: SessionCard): number {
  return Math.max(...[card.startedAt, card.turnStartedAt, card.promptedAt, card.endedAt].flatMap(at => (at !== undefined && !Number.isNaN(Date.parse(at)) ? [Date.parse(at)] : [])))
}

/** Every session here: those of `projects` and those in none, by their records, their checkouts and their folders in the sessions home. */
async function sessionsHere(projects: readonly ProjectRef[]): Promise<Session[]> {
  const home = sessionsHome()
  const cards = new Map<string, { card: SessionCard; project?: ProjectRef }>()
  const folders = new Map<string, string[]>()
  const add = (id: string, path: string): void => void folders.set(id, [...(folders.get(id) ?? []), path])
  const inProject = new Map<string, ProjectRef>()
  for (const card of await listSessions(home)) cards.set(card.id, { card })
  for (const project of projects) {
    for (const card of await listSessions(project.dir)) cards.set(card.id, { card, project })
    for (const { sessionId, path } of await worktreeDirEntries(project.dir)) {
      add(sessionId, path)
      inProject.set(sessionId, project)
    }
  }
  for (const { id, path } of await listSessionFolders(home)) add(id, path)
  return [...new Set([...cards.keys(), ...folders.keys()])].map(id => {
    const recorded = cards.get(id)
    // Two clones of one repository share their records: the one with its checkout is where it worked.
    const project = inProject.get(id) ?? recorded?.project
    return { id, folders: folders.get(id) ?? [], ...(recorded ? { card: recorded.card } : {}), ...(project ? { project } : {}) }
  })
}

/** Move `path` out of the way in one step, into Cleanup's own folder beside `folder`, a session's; where it is now. */
async function setAside(path: string, folder: string): Promise<string> {
  const going = join(dirname(folder), GOING)
  await mkdir(going, { recursive: true })
  const to = join(going, randomUUID())
  await rename(path, to)
  return to
}

const remove = (path: string): Promise<void> => rm(path, { recursive: true, force: true, maxRetries: 3 })

/** Delete Cleanup's own folders beside the sessions' folders, with what a clean-up cut short left in them. */
async function removeGoing(parents: readonly string[]): Promise<void> {
  for (const parent of parents) await remove(join(parent, GOING)).catch(() => {})
}

/** Clean up now. Answers once it is done; what it deletes is kept in its history as it goes. */
export async function clean(host: CleanHost, deps: CleanDeps = {}): Promise<void> {
  const { store, signal } = deps
  const now = (deps.now ?? (() => new Date()))()
  const uses = deps.inUse ?? inUse
  const isAlive = deps.isAlive ?? isPidAlive
  const at = now.toISOString()
  const readPeriods = () => Promise.all([host.settings.get(REBUILDABLE), host.settings.get(REBUILDABLE_DAYS), host.settings.get(WHOLE), host.settings.get(WHOLE_MONTHS), host.settings.get(ENTIRE), host.settings.get(ENTIRE_MONTHS)])
  let [rebuildable, rebuildableDays, whole, wholeMonths, entire, entireMonths] = await readPeriods()
  const projects = await host.projects()
  const sessions = await sessionsHere(projects)
  // On a full disk nothing can be written, and this is what makes room: it goes on, and is kept once it did.
  const note = () => changeHistory(history => ({ ...history, last: history.last?.at === at ? history.last : { at } }), store)
  const noted = await note().then(() => true, () => false)
  const parents = [...new Set(sessions.flatMap(session => session.folders.map(dirname)))]
  await removeGoing(parents)

  const working = async ({ id, card, project }: Session): Promise<boolean> =>
    card?.status === 'running' || card?.status === 'paused' || (await lockHolder(project?.dir ?? sessionsHome(), id, isAlive)) !== undefined
  /** Whether a session was not used for `days` days: by its record, else, with none (its project was taken off OpenAgent), by the files in its folder. */
  const unusedFor = async ({ card, folders }: Session, days: number): Promise<boolean> => {
    if (card !== undefined) return now.getTime() - lastTurn(card) > days * DAY_MS
    for (const folder of folders) if (await writtenSince(folder, days)) return false
    return true
  }

  /** Whether everything of a session may go after `months` months: only of one that ended, which its record says. */
  const mayGo = async (session: Session, months: number): Promise<boolean> => {
    const days = months * MONTH_DAYS
    if (session.card === undefined || !OVER.has(session.card.status) || !(await unusedFor(session, days))) return false
    for (const folder of session.folders) if (await writtenSince(folder, days)) return false
    return !(await uses(session.folders)) && !(await working(session))
  }
  const refOf = ({ id, project }: Session) => ({ id, ...(project ? { project } : {}) })

  /** Delete the whole folder of a session, where it may go: whether it did. */
  const deleteFolder = async (session: Session): Promise<boolean> => {
    if (session.folders.length === 0 || !(await mayGo(session, wholeMonths))) return false
    await sessionsOf(host.plugins).deleteFolder(refOf(session))
    return true
  }

  /** Delete a session, where it may go: whether it did. Its folder first: with its record gone, nothing would know whose it is. */
  const deleteEntire = async (session: Session): Promise<boolean> => {
    if (!(await mayGo(session, entireMonths))) return false
    await sessionsOf(host.plugins).deleteFolder(refOf(session))
    await sessionsOf(host.plugins).delete(refOf(session))
    return true
  }

  /** Delete what can be rebuilt in a session's folder: whether anything was worth it. */
  const deleteRebuildable = async (session: Session): Promise<boolean> => {
    if (!(await unusedFor(session, rebuildableDays))) return false
    const found = (await Promise.all(session.folders.map(async folder => (await rebuildableIn(folder, rebuildableDays, now.getTime())).map(path => ({ path, folder }))))).flat()
    const sizes = await sizesOf(found.map(one => one.path))
    const worth = found.filter(one => (sizes.get(one.path) ?? 0) >= LEAST_BYTES)
    if (worth.length === 0 || (await uses(session.folders)) || (await working(session))) return false
    const going: string[] = []
    for (const { path, folder } of worth) going.push(await setAside(path, folder))
    for (const path of going) await remove(path)
    return true
  }

  for (const session of sessions) {
    if (signal?.aborted) return
    if (await working(session)) continue
    const { id } = session
    try {
      // Read again for each session: what a person switches off while it cleans up stays from then on.
      ;[rebuildable, rebuildableDays, whole, wholeMonths, entire, entireMonths] = await readPeriods()
      const deleted = (entire && (await deleteEntire(session))) || (whole && (await deleteFolder(session))) || (rebuildable && (await deleteRebuildable(session)))
      if (deleted) await changeHistory(history => ({ ...history, pnpmDue: true }), store)
    } catch (err) {
      const error = `Could not clean the session ${id}: ${err instanceof Error ? err.message : String(err)}`
      console.log(`[cleanup] ${error}`)
      await changeHistory(history => ({ ...history, last: { at, error } }), store)
    }
  }
  await removeGoing(parents)
  if (!noted) await note()
  await cleanPnpm(host, deps)
}

/**
 * Clean pnpm's store of what the deleted `node_modules` alone used, once no session is at work: an install under way
 * may be about to link a file no other folder has yet, which pnpm would take for one nobody needs.
 */
export async function cleanPnpm(host: CleanHost, deps: CleanDeps = {}): Promise<void> {
  if ((await readHistory(deps.store)).pnpmDue !== true) return
  const isAlive = deps.isAlive ?? isPidAlive
  for (const dir of [sessionsHome(), ...(await host.projects()).map(project => project.dir)]) {
    for (const card of await listSessions(dir)) if ((await lockHolder(dir, card.id, isAlive)) !== undefined) return
  }
  await (deps.prune ?? prunePnpm)()
  await changeHistory(({ pnpmDue: _, ...history }) => history, deps.store)
}
