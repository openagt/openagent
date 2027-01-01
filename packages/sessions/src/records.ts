import { newestFirst, parseDiary, parseSessionCard, sessionCardFile, sessionDiaryFile, sessionIdOfFile, type AnyDiaryLine, type ListedSession, type SessionCard } from './record.js'

// Walking the sessions of a project's data. A session is two files in the folder of the person it
// is kept under, `<dir>/<person>/<id>.json` and `<id>.jsonl`; this module is the one place that
// lays them out, for every reader of them.

/** A reader of the records: the entries of a directory by name, and a file's text (`undefined` when it cannot be read). */
export interface RecordsReader {
  list(dir: string): Promise<string[]>
  read(path: string): Promise<string | undefined>
}

/** A session as the listings name it: the person it is kept under, by their folder, and its id. */
export interface SessionEntry {
  person: string
  id: string
}

/** One person's sessions under `dir`, by id, newest first: from their folder's listing alone, no card read. */
export async function sessionIdsOf(reader: RecordsReader, dir: string, person: string): Promise<string[]> {
  const ids = (await reader.list(`${dir}/${person}`)).flatMap(name => sessionIdOfFile(name) ?? [])
  return newestFirst(ids.map(id => ({ id }))).map(session => session.id)
}

/** Every session under `dir`, newest first, from the listings alone. */
export async function sessionEntries(reader: RecordsReader, dir: string): Promise<SessionEntry[]> {
  const entries: SessionEntry[] = []
  for (const person of await reader.list(dir)) for (const id of await sessionIdsOf(reader, dir, person)) entries.push({ person, id })
  return newestFirst(entries)
}

/** The session `id` with the person it is kept under: the first folder under `dir` that holds its card; `undefined` when none does. */
export async function findEntry(reader: RecordsReader, dir: string, id: string): Promise<SessionEntry | undefined> {
  for (const person of await reader.list(dir)) if ((await reader.list(`${dir}/${person}`)).includes(sessionCardFile(id))) return { person, id }
  return undefined
}

/** A session's card, `undefined` when it does not parse. */
export async function readCard(reader: RecordsReader, dir: string, session: SessionEntry): Promise<SessionCard | undefined> {
  return parseSessionCard((await reader.read(`${dir}/${session.person}/${sessionCardFile(session.id)}`)) ?? '')
}

/** How many cards are read at a time: a project keeps every session it had, and a process may have only so many files open. */
const READ_AT_ONCE = 64

/**
 * The card of every session under `dir`, newest first, each with the person it is kept under; one that
 * does not parse is left out. Read many at a time: one after the other, each waits for a turn of a
 * busy process, and a dashboard with 900 sessions waited 2 seconds for its list (#3061). With `ids`,
 * those sessions' alone.
 */
export async function readCards(reader: RecordsReader, dir: string, ids?: ReadonlySet<string>): Promise<ListedSession[]> {
  const entries = (await sessionEntries(reader, dir)).filter(session => !ids || ids.has(session.id))
  const cards: ListedSession[] = []
  for (let at = 0; at < entries.length; at += READ_AT_ONCE) {
    const read = await Promise.all(entries.slice(at, at + READ_AT_ONCE).map(async session => ({ session, card: await readCard(reader, dir, session) })))
    for (const { session, card } of read) if (card) cards.push({ ...card, person: session.person })
  }
  return cards
}

/** A session's diary, every line: `[]` for a session with no diary file. */
export async function readSessionDiary(reader: RecordsReader, dir: string, session: SessionEntry): Promise<AnyDiaryLine[]> {
  return parseDiary((await reader.read(`${dir}/${session.person}/${sessionDiaryFile(session.id)}`)) ?? '')
}
