import { mkdir, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { isPidAlive } from '@openagt/agent-driver'
import { sessionsHome, type Store } from '@openagt/local-data'
import type { Plugins, ProjectRef, Settings } from '@openagt/plugins'
import { listRuns, lockHolder, runName, sessionsOf, type RunCard } from '@openagt/sessions'
import { listSessionFolders, worktreeDirEntries } from '@openagt/sessions/folder'
import { prunePnpm, sizesOf, writtenSince } from './commands.js'
import { changeHistory, readHistory, type CleanedSession, type History } from './history.js'
import { inUse } from './in-use.js'
import { rebuildableIn } from './rebuildable.js'
import { MONTH_DAYS, REBUILDABLE, REBUILDABLE_DAYS, WHOLE, WHOLE_MONTHS } from './settings.js'

/**
 * A clean-up of this computer's session folders (#3322): what sessions installed and built stays in them for as long as
 * they do, and a session with no project keeps its folder forever.
 *
 * - **What can be rebuilt** (on): of a session not used for {@link REBUILDABLE_DAYS} days, what an install or a build
 *   makes again (`rebuildable.ts`). Nothing anyone made is lost.
 * - **Whole folders** (off until a person switches it on): of a session that ended and was not used for as many months as
 *   they set, its folder, with work that was not pushed. Its record stays.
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

/** A session with a folder on this computer. */
interface Session {
  id: string
  project?: ProjectRef
  /** Its record; none for a folder OpenAgent has no record of. */
  card?: RunCard
  /** Its checkout of its project, and its session's folder: what it worked in, its copies of repos, its scratch folder. */
  folders: string[]
}

const OVER = new Set(['done', 'stopped', 'failed'])

/** When a session was last used, by its record: its last turn's end, or its start. */
function lastTurn(card: RunCard): number {
  return Math.max(...[card.startedAt, card.turnStartedAt, card.promptedAt, card.endedAt].flatMap(at => (at !== undefined && !Number.isNaN(Date.parse(at)) ? [Date.parse(at)] : [])))
}

/** Every session with a folder here: those of `projects`, by their checkouts, and those in the sessions home. */
async function sessionsHere(projects: readonly ProjectRef[]): Promise<Session[]> {
  const home = sessionsHome()
  const cards = new Map<string, { card: RunCard; project?: ProjectRef }>()
  const folders = new Map<string, string[]>()
  const add = (id: string, path: string): void => void folders.set(id, [...(folders.get(id) ?? []), path])
  const inProject = new Map<string, ProjectRef>()
  for (const card of await listRuns(home)) cards.set(card.id, { card })
  for (const project of projects) {
    for (const card of await listRuns(project.dir)) cards.set(card.id, { card, project })
    for (const { agentId, path } of await worktreeDirEntries(project.dir)) {
      add(agentId, path)
      inProject.set(agentId, project)
    }
  }
  for (const { id, path } of await listSessionFolders(home)) add(id, path)
  return [...folders].map(([id, paths]) => {
    const { card, project = inProject.get(id) } = cards.get(id) ?? {}
    return { id, folders: paths, ...(card ? { card } : {}), ...(project ? { project } : {}) }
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

const said = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Clean up now. Answers once it is done; what it deletes is kept in its history as it goes. */
export async function clean(host: CleanHost, deps: CleanDeps = {}): Promise<void> {
  const { store, signal } = deps
  const now = (deps.now ?? (() => new Date()))()
  const uses = deps.inUse ?? inUse
  const isAlive = deps.isAlive ?? isPidAlive
  const at = now.toISOString()
  const [rebuildable, whole, wholeMonths] = await Promise.all([host.settings.get(REBUILDABLE), host.settings.get(WHOLE), host.settings.get(WHOLE_MONTHS)])
  const wholeDays = wholeMonths * MONTH_DAYS
  const projects = await host.projects()
  const sessions = await sessionsHere(projects)
  const known = new Set(sessions.map(session => session.id))
  await changeHistory(history => ({ ...history, looked: at, untold: Object.fromEntries(Object.entries(history.untold).filter(([id, gone]) => gone.what === 'whole' || known.has(id))) }), store)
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

  /** Delete the whole folder of a session, where it may go: whether it did. Only of one that ended, which its record says. */
  const dropWhole = async (session: Session): Promise<CleanedSession | undefined> => {
    if (session.card === undefined || !OVER.has(session.card.status) || !(await unusedFor(session, wholeDays))) return undefined
    for (const folder of session.folders) if (await writtenSince(folder, wholeDays)) return undefined
    const bytes = sum(await sizesOf(session.folders))
    if ((await uses(session.folders)) || (await working(session))) return undefined
    await sessionsOf(host.plugins).dropFiles({ id: session.id, ...(session.project ? { project: session.project } : {}) })
    return cleaned(session, 'whole', bytes)
  }

  /** Delete what can be rebuilt in a session's folder: how much that was, none where nothing was worth it. */
  const dropRebuildable = async (session: Session): Promise<CleanedSession | undefined> => {
    if (!(await unusedFor(session, REBUILDABLE_DAYS))) return undefined
    const found = (await Promise.all(session.folders.map(async folder => (await rebuildableIn(folder, REBUILDABLE_DAYS, now.getTime())).map(path => ({ path, folder }))))).flat()
    const sizes = await sizesOf(found.map(one => one.path))
    const worth = found.filter(one => (sizes.get(one.path) ?? 0) >= LEAST_BYTES)
    if (worth.length === 0 || (await uses(session.folders)) || (await working(session))) return undefined
    const going: string[] = []
    for (const { path, folder } of worth) going.push(await setAside(path, folder))
    for (const path of going) await remove(path)
    return cleaned(session, 'rebuildable', sum(new Map(worth.map(({ path }) => [path, sizes.get(path)!]))))
  }

  const keep = (change: (cleanUp: History['cleanUps'][number]) => History['cleanUps'][number], history: History): History => {
    const [last, ...before] = history.cleanUps
    const current = last?.at === at ? last : { at, sessions: [], failed: [] }
    return { ...history, cleanUps: [change(current), ...(last?.at === at ? before : history.cleanUps)] }
  }
  for (const session of sessions) {
    if (signal?.aborted) return
    if (await working(session)) continue
    try {
      const done = (whole ? await dropWhole(session) : undefined) ?? (rebuildable ? await dropRebuildable(session) : undefined)
      if (done === undefined) continue
      await changeHistory(history => ({ ...keep(one => ({ ...one, sessions: [...one.sessions, done] }), history), pnpmDue: true, untold: { ...history.untold, [done.id]: { at, what: done.what } } }), store)
    } catch (err) {
      await changeHistory(history => keep(one => ({ ...one, failed: [...one.failed, { id: session.id, error: said(err) }] }), history), store)
    }
  }
  await removeGoing(parents)
  await cleanPnpm(host, deps)
}

function cleaned({ id, card, project }: Session, what: CleanedSession['what'], bytes: number): CleanedSession {
  const name = card && runName({ title: card.title, prompt: card.intent }, card.branch)
  return { id, ...(project ? { projectId: project.id } : {}), ...(name !== undefined ? { name } : {}), what, bytes }
}

const sum = (sizes: Map<string, number>): number => [...sizes.values()].reduce((all, bytes) => all + bytes, 0)

/**
 * Clean pnpm's store of what the deleted `node_modules` alone used, once no session is at work: an install under way
 * may be about to link a file no other folder has yet, which pnpm would take for one nobody needs.
 */
export async function cleanPnpm(host: CleanHost, deps: CleanDeps = {}): Promise<void> {
  if ((await readHistory(deps.store)).pnpmDue !== true) return
  const isAlive = deps.isAlive ?? isPidAlive
  for (const dir of [sessionsHome(), ...(await host.projects()).map(project => project.dir)]) {
    for (const card of await listRuns(dir)) if ((await lockHolder(dir, card.id, isAlive)) !== undefined) return
  }
  await (deps.prune ?? prunePnpm)()
  await changeHistory(({ pnpmDue: _, ...history }) => history, deps.store)
}
