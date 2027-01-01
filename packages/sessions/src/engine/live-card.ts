import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileWhole } from '@openagt/local-data'
import { logCardFile, logDiaryFile } from '@openagt/agent-driver'
import type { By } from '../by.js'
import { formatDiary, parseDiary, parseSessionCard, type AnyDiaryLine, type SessionCard, type CardStatus } from '../record.js'
import { DASHBOARD_DIR } from './names.js'
import { runnerMark } from './records.js'

/**
 * A session's live record: the card and the diary agent-driver keeps under `.openagent/` in the
 * session's checkout, in the session record's shape, while the agent works. The dashboard reads them
 * there; the session copies them into the project's data unchanged when it ends; the sweep
 * reads them to find a session whose process died, and closes them from outside.
 */

/** The inbox's file name under the live directory: what reaches the agent from outside. */
export const INBOX_FILE = 'inbox.jsonl'

/** The dashboard's directory in a checkout, where the two files live: the one it has in the project itself. */
export function liveDir(checkout: string): string {
  return join(checkout, DASHBOARD_DIR)
}

export function inboxPath(checkout: string): string {
  return join(liveDir(checkout), INBOX_FILE)
}

/**
 * Keep the live directory out of git in this checkout alone, so the tree stays clean for the
 * reclaim: a `.gitignore` of `*` inside it. Never a rule in the repository's shared exclude file,
 * which every checkout reads, the project's own included, where it would hide a file the project
 * tracks there. A `.gitignore` already there is kept as it is.
 */
export async function hideLiveDir(checkout: string): Promise<void> {
  const dir = liveDir(checkout)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err
  })
}

/** A checkout's live card, or `undefined` when it holds none, it does not parse, or it is not this tool's (no mark). */
export async function readLiveCard(checkout: string, id: string): Promise<SessionCard | undefined> {
  const raw = await readFile(join(liveDir(checkout), logCardFile(id)), 'utf8').catch(() => undefined)
  if (raw === undefined) return undefined
  const card = parseSessionCard(raw)
  return card && runnerMark(card) ? card : undefined
}

/** A checkout's live diary, every line that parses. */
export async function readLiveDiary(checkout: string, id: string): Promise<AnyDiaryLine[]> {
  const raw = await readFile(join(liveDir(checkout), logDiaryFile(id)), 'utf8').catch(() => '')
  return parseDiary(raw)
}

/**
 * Close a checkout's live record from outside its process: the `ended` line after the lines that
 * read, the card's status set. Best-effort. The diary is written whole: a computer that went down
 * hard leaves the last lines written before it as NUL bytes or a torn line, and a line appended
 * after them would never read, nor would the record copied from it say how the session ended.
 */
export async function endLiveCard(checkout: string, card: SessionCard, status: Exclude<CardStatus, 'running'>, detail: string, at: string, by?: By): Promise<SessionCard> {
  const ended: SessionCard = { ...card, status, endedAt: at }
  const diary = await readLiveDiary(checkout, card.id)
  await writeFileWhole(join(liveDir(checkout), logDiaryFile(card.id)), formatDiary([...diary, { kind: 'ended', status, detail, ...(by !== undefined ? { by } : {}), at }])).catch(() => {})
  await writeFileWhole(join(liveDir(checkout), logCardFile(card.id)), JSON.stringify(ended, null, 2) + '\n').catch(() => {})
  return ended
}
