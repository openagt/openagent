import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { waitingPath } from '@openagt/sessions'

/**
 * What a session owes on GitHub (#3841): each comment OpenAgent handed it, as a message while it worked
 * or in the prompt that woke it, the words that do not call it among them (#2770: whether to answer
 * is the agent's call, and one it leaves it clears with a ❤️, `github-auto-reply left <url>`), and whether each is answered. The check adds a line as it hands a
 * comment, and clears it once the session's account answered it there: a reply in a line comment's own
 * thread, or a comment that links to it or quotes it. The agent clears one itself when it did what
 * the comment asks and no reply says so (`github-auto-reply owed done <url>`). Before it starts on
 * one, it puts 🚀 on it (`github-auto-reply working <url>`), beside OpenAgent's 👀, so
 * whoever wrote it sees an agent works on it, with no comment that says so. A session that ends with
 * a line open is woken for it, once: a wake whose leg failed before the agent did anything (its
 * account refused) is no wake, a few times at most. One still open once that wake is over is cleared by what
 * tells its writer so, a notice on GitHub (`unanswered.ts`). The session's page shows the list.
 *
 * One file per session, beside the lines that wait for its next leg, in the folder its sessions are kept in:
 * the project's, or the sessions home for a session with no project. It outlives the session's copy.
 */

/** One comment a session was handed. */
export interface OwedLine {
  /** The comment's address on GitHub: what it is known and cleared by. */
  url: string
  /** It, on one line, as the session was handed it: "@brillout on #3841, src/a.ts line 3: Why?". */
  said: string
  /** Its id on GitHub: what the agent's 🚀 goes on once it works on it (`working`). */
  id?: string
  /** When it was handed. */
  handed: string
  /** Answered or done: when, and how, the reply's address or what the agent said it did. */
  done?: { at: string; how: string }
  /** The session ended with it open and was woken for it, then (ISO 8601): it is not woken for it again, unless that leg failed before its agent did anything. */
  woken?: string
  /** The session cannot be woken for it yet, and its writer was told so: the notice's address. */
  notice?: string
  /** How many wakes for it failed before the agent did anything (its account refused, its program not started): each gave the wake back, up to {@link MISSED_WAKES}. */
  missed?: number
}

/** How many wakes that never reached the agent a line gets again: a session that cannot start at all is not woken at every look. */
export const MISSED_WAKES = 3

/** The variable that names a session's owed list to the session's agent: what `owed` reads and clears. */
export const OWED_ENV = 'OPENAGENT_GITHUB_OWED'

/** Where the session `id` of `dir` keeps what it owes. */
export function owedPath(dir: string, id: string): string {
  return join(dirname(waitingPath(dir, id)), `${id}.github-owed.json`)
}

/**
 * Where the comments wait that a session started for the thread at `thread`, its address, as `account`
 * (none: the account sessions use) will owe: the check writes them as it tells the scheduler to start
 * one, before the session has an id; the session takes them onto its own list as it starts ({@link
 * takeOwed}), before its agent can answer one. A thread may get a session of each account called there.
 */
export function owedForPath(dir: string, thread: string, account?: string): string {
  const what = account !== undefined ? `${thread} as ${account.toLowerCase()}` : thread
  return join(dirname(waitingPath(dir, 'for')), `for-${createHash('sha256').update(what).digest('hex').slice(0, 16)}.github-owed.json`)
}

/** Move what waits at `from` onto the list at `to`, each comment once, and leave nothing at `from`. */
export async function takeOwed(from: string, to: string): Promise<void> {
  const waiting = await readOwed(from)
  if (waiting.length > 0) await updateOwed(to, lines => owe(lines, waiting))
  await rm(from, { force: true })
}

/** What the file at `path` holds; none for no file, or one in a shape not known. */
export async function readOwed(path: string): Promise<OwedLine[]> {
  const raw = await readFile(path, 'utf8').catch(() => undefined)
  if (raw === undefined) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter(isOwedLine) : []
  } catch {
    return []
  }
}

function isOwedLine(value: unknown): value is OwedLine {
  const v = value as Partial<OwedLine> | null
  if (typeof v !== 'object' || v === null || typeof v.url !== 'string' || typeof v.said !== 'string' || typeof v.handed !== 'string' || (v.id !== undefined && typeof v.id !== 'string')) return false
  return (v.done === undefined || (typeof v.done === 'object' && v.done !== null && typeof v.done.at === 'string' && typeof v.done.how === 'string')) && (v.woken === undefined || typeof v.woken === 'string') && (v.notice === undefined || typeof v.notice === 'string') && (v.missed === undefined || typeof v.missed === 'number')
}

/** Change what the file at `path` holds, written whole in one step: a reader never sees half of it. */
export async function updateOwed(path: string, change: (lines: OwedLine[]) => OwedLine[]): Promise<OwedLine[]> {
  const lines = change(await readOwed(path))
  await mkdir(dirname(path), { recursive: true })
  const writing = `${path}.${process.pid}-${Date.now()}`
  await writeFile(writing, JSON.stringify(lines))
  await rename(writing, path)
  return lines
}

/** `lines` with `added` after them, each comment once: one handed again keeps its first line, but one handed after it was cleared, as it was edited since, is owed anew. */
export function owe(lines: readonly OwedLine[], added: readonly OwedLine[]): OwedLine[] {
  const standing = lines.filter(line => line.done === undefined || !added.some(one => one.url === line.url && Date.parse(one.handed) > Date.parse(line.done!.at)))
  return [...standing, ...added.filter((line, i) => !standing.some(one => one.url === line.url) && added.findIndex(one => one.url === line.url) === i)]
}

/** `lines` with the open one of `url` cleared at `at`, by `how`. */
export function clear(lines: readonly OwedLine[], url: string, at: string, how: string): OwedLine[] {
  return lines.map(line => (line.url === url && line.done === undefined ? { ...line, done: { at, how } } : line))
}

/** The open lines. */
export const open = (lines: readonly OwedLine[]): OwedLine[] => lines.filter(line => line.done === undefined)
