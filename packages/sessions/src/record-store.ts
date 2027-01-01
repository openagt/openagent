import { execFile } from 'node:child_process'
import { basename, dirname, join, resolve } from 'node:path'
import { nodeDataFiles, dataDir, writeData, type DataFiles, type DataWrite, sessionsHome, sessionsHomeOf, dataScopeAt } from '@openagt/local-data'
import { nodeGitRunner, addressOfRemote, repositoryAddress, type GitRunner } from '@openagt/git'
import { noreplyEmail, teamCallerOf, type TeamCaller } from '@openagt/team'
import { byGivenName } from './given-name.js'
import { ELSEWHERE_DIR, SESSIONS_DIR, formatDiary, formatSessionCard, parseDiary, parseSessionCard, personDir, sessionCardFile, sessionDiaryFile, isSessionId, type ListedSession, type AnyDiaryLine, type SessionCard, type SessionPatch } from './record.js'
import { findEntry, readCard, readCards, type RecordsReader } from './records.js'

// Where the sessions live: `sessions/<who>/<id>.json` and `<id>.jsonl` in the project's data directory
// in the personal folder. This module reads that directory, walking it as `records.ts` does, and
// writes through the caller's funnel. The `logs` command reads with `records.ts` alone.
//
// A session is recorded in its project's data, a session with no project in the sessions home; and
// again in the data of each project it has a copy of (`ELSEWHERE_DIR`), so that project's reply check
// hears what is said on the pull requests it opened there, and its logs list a session with no
// project: every write, patch and delete of its record goes to each of them after its own.

/** The plain-file seams an operation on the records needs. */
export type RecordFiles = DataFiles

/** A caller's write funnel: apply `op` to the project's data, one write at a time. The default is the project's data write; a test's fake stands in. */
export type RecordFunnel = (root: string, op: (dir: string) => Promise<void>) => Promise<DataWrite>

/** Injectable seams so every operation is unit-testable off disk and git; production takes the defaults. */
export interface RecordDeps extends Partial<RecordFiles> {
  funnel?: RecordFunnel
  git?: GitRunner
  /**
   * The folders of the projects on this computer's list: a session is recorded in the data of each of
   * them it has a copy of, too. Without it, where it is alone.
   */
  projects?: () => Promise<readonly string[]>
}

/** The default funnel: the project's data write. */
export const recordFunnel: RecordFunnel = async (root, op) => writeData(await dataScopeAt(root), op)

/** Fill in whatever a caller left out, so an operation reads the same way in tests and out. */
export function resolveRecordDeps(deps: RecordDeps): RecordFiles & { funnel: RecordFunnel; git: GitRunner; projects?: () => Promise<readonly string[]> } {
  const fs = nodeDataFiles()
  return {
    ...(deps.projects ? { projects: deps.projects } : {}),
    read: deps.read ?? fs.read,
    write: deps.write ?? fs.write,
    remove: deps.remove ?? fs.remove,
    list: deps.list ?? fs.list,
    funnel: deps.funnel ?? recordFunnel,
    git: deps.git ?? nodeGitRunner(),
  }
}

/** The sessions directory inside the project's data. */
function sessionsDir(data: string): string {
  return join(data, SESSIONS_DIR)
}

/** The project's sessions directory, from anywhere in the project's clone. */
export async function sessionsPath(root: string, git: GitRunner = nodeGitRunner()): Promise<string> {
  return sessionsDir(await dataDir(await dataScopeAt(root, git)))
}

/** The files as a reader of the records: a file that cannot be read reads as absent. */
function asRecords(r: RecordFiles): RecordsReader {
  return { list: dir => r.list(dir), read: path => r.read(path).catch(() => undefined) }
}

/** The card and diary paths of one session inside the project's data, searched across every person's directory; `undefined` when it is nowhere. */
async function locate(data: string, id: string, r: RecordFiles): Promise<{ card: string; diary: string } | undefined> {
  if (!isSessionId(id)) return undefined
  const dir = sessionsDir(data)
  const session = await findEntry(asRecords(r), dir, id)
  return session && { card: join(dir, session.person, sessionCardFile(id)), diary: join(dir, session.person, sessionDiaryFile(id)) }
}

/**
 * Every session of the project, newest first, each with the person it is
 * kept under: each person's directory is read, a card that does not parse is skipped. `since`
 * (epoch ms) keeps only the sessions started at or after it. Never throws: a missing directory is no sessions.
 */
export async function listSessions(root: string, opts: { since?: number } = {}, deps: RecordDeps = {}): Promise<ListedSession[]> {
  const r = resolveRecordDeps(deps)
  const cards = await readCards(asRecords(r), await sessionsPath(root, r.git))
  const since = opts.since
  return since === undefined ? cards : cards.filter(card => Date.parse(card.startedAt) >= since)
}

/**
 * The sessions of elsewhere that had a copy of the project (`ELSEWHERE_DIR`), as their records were copied
 * into its data, each with the person it is kept under: what works on the project from a session
 * with no project or from another project, its pull requests among it. Never throws: none is none.
 */
export async function listCopiedSessions(root: string, deps: RecordDeps = {}): Promise<ListedSession[]> {
  const r = resolveRecordDeps(deps)
  return readCards(asRecords(r), join(await dataDir(await dataScopeAt(root, r.git)), ELSEWHERE_DIR))
}

/** One session of elsewhere that had a copy of the project, as its record was copied into its data; `undefined` when there is none such. */
export async function findCopiedSession(root: string, id: string, deps: RecordDeps = {}): Promise<SessionCard | undefined> {
  if (!isSessionId(id)) return undefined
  const r = resolveRecordDeps(deps)
  const dir = join(await dataDir(await dataScopeAt(root, r.git)), ELSEWHERE_DIR)
  const session = await findEntry(asRecords(r), dir, id)
  return session && readCard(asRecords(r), dir, session)
}

/** Where a copied session's own record is, and where it goes on: its project's folder, or the sessions home for a session with no project. */
export function copyHome(card: SessionCard): string {
  return card.projectDir ?? sessionsHome()
}

/** Where one session's two files sit, or `undefined` when the session is not there. */
export async function sessionFiles(root: string, id: string, deps: RecordDeps = {}): Promise<{ card: string; diary: string } | undefined> {
  const r = resolveRecordDeps(deps)
  return locate(await dataDir(await dataScopeAt(root, r.git)), id, r)
}

/** One session's card, or `undefined` when there is no such session or its card does not parse. */
export async function findSession(root: string, id: string, deps: RecordDeps = {}): Promise<SessionCard | undefined> {
  const r = resolveRecordDeps(deps)
  const files = await sessionFiles(root, id, deps)
  return files ? parseSessionCard(await r.read(files.card).catch(() => '')) : undefined
}

/** The sessions `ids` of the project alone, each with the person it is kept under, as {@link listSessions} has them: no other session's card is read. */
export async function findSessions(root: string, ids: readonly string[], deps: RecordDeps = {}): Promise<ListedSession[]> {
  const r = resolveRecordDeps(deps)
  return readCards(asRecords(r), await sessionsPath(root, r.git), new Set(ids))
}

/** One session's diary, every line: `[]` for a session with no diary file, `undefined` for no such session. */
export async function readDiary(root: string, id: string, deps: RecordDeps = {}): Promise<AnyDiaryLine[] | undefined> {
  const r = resolveRecordDeps(deps)
  const files = await sessionFiles(root, id, deps)
  if (!files) return undefined
  return parseDiary(await r.read(files.diary).catch(() => ''))
}

/**
 * git's `user.email` in `root` by the person's own settings alone, without the ones the process's
 * environment adds (`GIT_CONFIG_*`). A session that works as an account of OpenAgent's has that
 * account's name put on the commits made in its project through them: whom the commits are by,
 * not who started the session. Empty where the person's own settings name nobody, or git cannot say.
 */
function ownEmail(root: string): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_CONFIG_(COUNT$|KEY_|VALUE_)/.test(key)))
  return new Promise(resolve => execFile('git', ['config', 'user.email'], { cwd: root, env, timeout: 10_000 }, (err, stdout) => resolve(err ? '' : String(stdout).trim())))
}

/** Whom a session was started for on a computer shared by a team, as its runner's mark keeps it. */
function startedForOf(card: SessionCard): TeamCaller | undefined {
  const mark = card.caller?.['runner']
  return mark && typeof mark === 'object' ? teamCallerOf((mark as Record<string, unknown>)['startedFor']) : undefined
}

/**
 * Record a session: its card and its diary, under the directory of the person who
 * started it, the one the repository commits as by the person's own settings (an account the session
 * works as is not that person; where those settings name nobody, whoever git commits as there) — or where the session already sits, when it does, so a session recorded again
 * (its ending, written by a later process) stays in one place, and under the name a person gave it. Never throws.
 */
export async function writeSession(root: string, card: SessionCard, diary: readonly AnyDiaryLine[], deps: RecordDeps = {}): Promise<DataWrite> {
  const r = resolveRecordDeps(deps)
  if (!isSessionId(card.id)) return { ok: false, error: `not a session id: ${card.id}` }
  // On a computer shared by a team, the session is its person's, under their address at GitHub: not the computer's git user's.
  const startedFor = startedForOf(card)
  const person = personDir(startedFor ? noreplyEmail(startedFor) : (await ownEmail(root)) || (await r.git(['config', 'user.email'], root).catch(() => '')))
  kept.delete(root)
  let keptUnder = person
  let named = card
  const written = await r.funnel(root, async data => {
    const existing = await locate(data, card.id, r)
    named = byGivenName(card, existing && parseSessionCard(await r.read(existing.card).catch(() => '')))
    const files = existing ?? {
      card: join(sessionsDir(data), person, sessionCardFile(card.id)),
      diary: join(sessionsDir(data), person, sessionDiaryFile(card.id)),
    }
    keptUnder = basename(dirname(files.card))
    await r.write(files.card, formatSessionCard(named))
    await r.write(files.diary, formatDiary(diary))
  })
  if (written.ok) await copyOut(root, named, async () => diary, keptUnder, r)
  return written
}

/** Two folders the same once each is made absolute and loses a trailing separator. */
const sameFolder = (a: string, b: string): boolean => resolve(a) === resolve(b)

/** The repositories a session's copies opened pull requests on, by their addresses (`github.com/me/shop`), as its writer's key keeps them (`copyPrs`). */
function copyPrRepositories(card: SessionCard): string[] {
  const prs = card.caller?.['copyPrs']
  if (!Array.isArray(prs)) return []
  return prs.flatMap(pr => {
    const address = typeof pr?.url === 'string' ? addressOfRemote((pr.url as string).replace(/\/pull\/\d+\/?$/, '')) : undefined
    return address !== undefined ? [address] : []
  })
}

/**
 * The projects a session is recorded in beside its own record: each on this computer's list it has a
 * copy of, by the folder a copy was made from (a repo ticked in Context, `branches add`), or by the
 * repository a copy of its opened a pull request on: a clone its agent made itself has no folder it
 * came from (#2770). Never its own project, nor any without the list.
 */
async function copiedInto(root: string, card: SessionCard, r: { projects?: () => Promise<readonly string[]>; git: GitRunner }): Promise<string[]> {
  if (!r.projects) return []
  const repos = (card.caller?.['runner'] as { repos?: unknown } | undefined)?.repos
  const froms = Array.isArray(repos) ? repos.flatMap(repo => (typeof repo?.from === 'string' ? [repo.from as string] : [])) : []
  const opened = copyPrRepositories(card)
  if (froms.length === 0 && opened.length === 0) return []
  const projects = (await r.projects().catch((): readonly string[] => [])).filter(project => !sameFolder(project, root))
  const own = opened.length > 0 ? await repositoryAddress(root, r.git).catch(() => undefined) : undefined
  const copied = await Promise.all(
    projects.map(async project => {
      if (froms.some(from => sameFolder(from, project))) return true
      if (opened.length === 0) return false
      const address = await repositoryAddress(project, r.git).catch(() => undefined)
      return address !== undefined && address !== own && opened.includes(address)
    }),
  )
  return projects.filter((_, at) => copied[at])
}

/**
 * Write the session's record into each project it is recorded in beside its own ({@link copiedInto}):
 * its card, naming the project it is in when it is one's, and its whole diary, read only when
 * there is somewhere to write it. Kept under the person its copy there is kept under, else `person`.
 */
async function copyOut(root: string, card: SessionCard, diary: () => Promise<readonly AnyDiaryLine[]>, person: string, r: RecordFiles & { funnel: RecordFunnel; git: GitRunner; projects?: () => Promise<readonly string[]> }): Promise<void> {
  const copies = await copiedInto(root, card, r)
  if (copies.length === 0) return
  const copied = formatSessionCard((await sessionsHomeOf(root)) === undefined ? { ...card, projectDir: resolve(root) } : card)
  const lines = formatDiary(await diary())
  for (const copy of copies) {
    await r.funnel(copy, async data => {
      const dir = join(data, ELSEWHERE_DIR, (await copyEntry(data, card.id, r)) ?? person)
      await r.write(join(dir, sessionCardFile(card.id)), copied)
      await r.write(join(dir, sessionDiaryFile(card.id)), lines)
    })
  }
}

/** The person a session's copy of its record is kept under in a project's data, when it is there. */
async function copyEntry(data: string, id: string, r: RecordFiles): Promise<string | undefined> {
  return (await findEntry(asRecords(r), join(data, ELSEWHERE_DIR), id))?.person
}

/**
 * Patch onto a session's card what its own process does not write: a late fact, such as the branch its work
 * landed on or the pull request, or the name a person gave the session.
 * True when the card now carries it; false when there is no such session.
 */
export async function patchSession(root: string, id: string, patch: SessionPatch, deps: RecordDeps = {}): Promise<boolean> {
  const r = resolveRecordDeps(deps)
  let patched: { card: SessionCard; diary: string; person: string } | undefined
  const result = await r.funnel(root, async data => {
    patched = undefined
    const files = await locate(data, id, r)
    const card = files ? parseSessionCard(await r.read(files.card).catch(() => '')) : undefined
    if (!files || !card) return
    const { landed, copyPrs, setAside, name, ...late } = patch
    const facts = { ...late, ...(name !== undefined ? { title: name, renamed: true as const } : {}) }
    const { branch: _gone, ...branchless } = card
    const withFacts = landed ? { ...branchless, ...facts, caller: { baseCommit: landed.from, ...card.caller, landed: landed.commit } } : { ...card, ...facts }
    const kept = { ...(copyPrs ? { copyPrs } : {}), ...(setAside ? { setAside } : {}) }
    const next = Object.keys(kept).length > 0 ? { ...withFacts, caller: { ...withFacts.caller, ...kept } } : withFacts
    await r.write(files.card, formatSessionCard(next))
    patched = { card: next, diary: files.diary, person: basename(dirname(files.card)) }
  })
  kept.delete(root)
  const done: { card: SessionCard; diary: string; person: string } | undefined = patched
  if (done === undefined) return false
  // A late fact may make the session another project's too: a pull request its copy opened there.
  await copyOut(root, done.card, async () => parseDiary(await r.read(done.diary).catch(() => '')), done.person, r)
  return result.ok
}

/**
 * Add lines at the end of a session's diary, as kept in the project's data: what was done to a session that
 * has ended, from outside it. True when its diary has them now; false when there
 * is no such session.
 */
export async function appendDiary(root: string, id: string, lines: readonly AnyDiaryLine[], deps: RecordDeps = {}): Promise<boolean> {
  const r = resolveRecordDeps(deps)
  let appended: { card: SessionCard; diary: AnyDiaryLine[]; person: string } | undefined
  const result = await r.funnel(root, async data => {
    appended = undefined
    const files = await locate(data, id, r)
    if (!files) return
    const diary = [...parseDiary(await r.read(files.diary).catch(() => '')), ...lines]
    await r.write(files.diary, formatDiary(diary))
    const card = parseSessionCard(await r.read(files.card).catch(() => ''))
    if (card) appended = { card, diary, person: basename(dirname(files.card)) }
  })
  kept.delete(root)
  const done: { card: SessionCard; diary: AnyDiaryLine[]; person: string } | undefined = appended
  if (done === undefined) return false
  await copyOut(root, done.card, async () => done.diary, done.person, r)
  return result.ok
}

/**
 * Delete a session: its card, its diary, and any other file named after its id that another package
 * keeps beside them (`<id>.<anything>`). Answers whether it was there.
 */
export async function deleteSession(root: string, id: string, deps: RecordDeps = {}): Promise<{ ok: true; found: boolean } | { ok: false; error: string }> {
  const r = resolveRecordDeps(deps)
  let found = false
  let card: SessionCard | undefined
  const result = await r.funnel(root, async data => {
    const files = await locate(data, id, r)
    if (!files) return
    found = true
    card = parseSessionCard(await r.read(files.card).catch(() => ''))
    await removeNamed(dirname(files.card), id, r)
  })
  kept.delete(root)
  if (!result.ok) return result
  const deleted: SessionCard | undefined = card
  if (deleted === undefined) return { ok: true, found }
  for (const copy of await copiedInto(root, deleted, r)) {
    await r.funnel(copy, async data => {
      const person = await copyEntry(data, id, r)
      if (person !== undefined) await removeNamed(join(data, ELSEWHERE_DIR, person), id, r)
    })
  }
  return { ok: true, found }
}

/** Every file in `dir` named after the session `id`: its card, its diary, and any other `<id>.<anything>`. */
async function removeNamed(dir: string, id: string, r: RecordFiles): Promise<void> {
  for (const name of await r.list(dir)) if (name.startsWith(`${id}.`)) await r.remove(join(dir, name))
}

/** How long a project's records, once read, answer the lists of them: a dashboard asks many lists at each poll. */
const RECORDS_KEPT_MS = 2_000

/** The records each project's last kept list read, and the sessions that had a folder then. */
const kept = new Map<string, { at: number; records: Promise<ListedSession[]>; working: Set<string> }>()

/**
 * A project's sessions as {@link listSessions} reads them, from the last read while it is fresh: for a reader
 * that lists them again and again. `working` are the sessions with a folder now: one whose folder went
 * since that read was recorded a moment before it went, so the records are read again then, or its
 * row would blink out until the next read. A write through this module reads them again too.
 */
export function keptSessions(root: string, working: readonly string[]): Promise<ListedSession[]> {
  const now = new Set(working)
  const last = kept.get(root)
  const gone = last !== undefined && [...last.working].some(id => !now.has(id))
  if (last && !gone && Date.now() - last.at < RECORDS_KEPT_MS) {
    last.working = now
    return last.records
  }
  const records = listSessions(root).catch((): ListedSession[] => [])
  kept.set(root, { at: Date.now(), records, working: now })
  return records
}
