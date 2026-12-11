import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { waitingPath } from '@openagt/agent-driver'

/**
 * What a run owes on GitHub (#3841): each comment OpenAgent handed it, as a message while it worked
 * or in the prompt that woke it, and the words that do not call it that it took ({@link LeftLine}),
 * and whether each is answered. The check adds a line as it hands a
 * comment, and clears it once the run's account answered it there: a reply in a line comment's own
 * thread, or a comment that links to it or quotes it. The agent clears one itself when it did what
 * the comment asks and no reply says so (`github-auto-reply owed done <url>`). A run that ends with
 * a line open is woken for it, once. The session's page shows the list.
 *
 * One file per run, beside the lines that wait for its next leg, in the folder its runs are kept in:
 * the project's, or the sessions home for a session with no project. It outlives the run's checkout.
 */

/** One comment a run was handed, or words it took that do not call it. */
export interface OwedLine {
  /** The comment's address on GitHub: what it is known and cleared by. */
  url: string
  /** It, on one line, as the run was handed it: "@brillout on #3841, src/a.ts line 3: Why?". */
  said: string
  /** When it was handed; words that do not call it, when the run took them. */
  handed: string
  /** Answered or done: when, and how, the reply's address or what the agent said it did. */
  done?: { at: string; how: string }
  /** The run ended with it open and was woken for it: it is not woken for it again. */
  woken?: true
}

/** The variable that names a run's owed list to the run's agent: what `owed` reads and clears. */
export const OWED_ENV = 'OPENAGENT_GITHUB_OWED'

/** Where the run `id` of `dir` keeps what it owes. */
export function owedPath(dir: string, id: string): string {
  return join(dirname(waitingPath(dir, id)), `${id}.github-owed.json`)
}

/**
 * Where the comments wait that a run started for the thread at `thread`, its address, as `account`
 * (none: the account runs use) will owe: the check writes them as it tells the scheduler to start
 * one, before the run has an id; the run takes them onto its own list as it starts ({@link
 * takeOwed}), before its agent can answer one. A thread may get a run of each account called there.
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
  if (typeof v !== 'object' || v === null || typeof v.url !== 'string' || typeof v.said !== 'string' || typeof v.handed !== 'string') return false
  return (v.done === undefined || (typeof v.done === 'object' && v.done !== null && typeof v.done.at === 'string' && typeof v.done.how === 'string')) && (v.woken === undefined || v.woken === true)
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

/** `lines` with `added` after them, each comment once: one handed again keeps its first line. */
export function owe(lines: readonly OwedLine[], added: readonly OwedLine[]): OwedLine[] {
  return [...lines, ...added.filter((line, i) => !lines.some(one => one.url === line.url) && added.findIndex(one => one.url === line.url) === i)]
}

/** `lines` with the open one of `url` cleared at `at`, by `how`. */
export function clear(lines: readonly OwedLine[], url: string, at: string, how: string): OwedLine[] {
  return lines.map(line => (line.url === url && line.done === undefined ? { ...line, done: { at, how } } : line))
}

/** The open lines. */
export const open = (lines: readonly OwedLine[]): OwedLine[] => lines.filter(line => line.done === undefined)

/**
 * Words a run was handed that do not call it, where it was called or on the issue it answered: its
 * callers', their teammates', or whoever opened the issue's (#2700). They may be people talking to
 * each other, or to themselves, so they are not owed and no look puts 👀 on them; the run may leave
 * them. Once it decides one is for it and goes on with it, it puts its own 👀 on it, as its account
 * (`github-auto-reply seen <url>`): by GitHub's id, which the run is not told, so the look keeps it here.
 * They are owed from then on, as a call is, cleared once the run answers them: whoever wrote them
 * sees them on its list (Rom's words on #2672 it answered were on none, as if it answered only its caller).
 */
export interface LeftLine extends Pick<OwedLine, 'url' | 'said'> {
  /** Their GitHub id, for the 👀. */
  id: string
}

/** Where the run whose owed list is at `owed` keeps the words it may leave: beside it. */
export function leftPath(owed: string): string {
  return owed.replace(/\.github-owed\.json$/, '.github-left.json')
}

/** What the file at `path` holds; none for no file, or one in a shape not known. */
export async function readLeft(path: string): Promise<LeftLine[]> {
  const raw = await readFile(path, 'utf8').catch(() => undefined)
  if (raw === undefined) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((v: Partial<LeftLine> | null): v is LeftLine => typeof v === 'object' && v !== null && typeof v.url === 'string' && typeof v.said === 'string' && typeof v.id === 'string') : []
  } catch {
    return []
  }
}

/** Add `added` to the file at `path`, each address once, written whole in one step. */
export async function addLeft(path: string, added: readonly LeftLine[]): Promise<void> {
  if (added.length === 0) return
  const lines = await readLeft(path)
  const all = [...lines, ...added.filter((line, i) => !lines.some(one => one.url === line.url) && added.findIndex(one => one.url === line.url) === i)]
  await mkdir(dirname(path), { recursive: true })
  const writing = `${path}.${process.pid}-${Date.now()}`
  await writeFile(writing, JSON.stringify(all))
  await rename(writing, path)
}
