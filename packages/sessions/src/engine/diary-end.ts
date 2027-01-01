import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { logDiaryFile } from '@openagt/agent-driver'
import { parseDiary, type AnyDiaryLine } from '../record.js'
import { sessionFiles } from '../record-store.js'
import { folderOf } from '../reads/session-reads.js'
import { liveDir } from './live-card.js'

// The end of a session's diary, for what its last leg came to: whether a usage limit stopped it
// (`limit-stop.ts`), whether its agent did anything at all.

/** How much of the diary's end is read: its last turn's end, many times over, and never the megabytes a long session has. */
const DIARY_TAIL_BYTES = 256 * 1024

/** The last `bytes` of a file, from its first whole line; `undefined` when it cannot be read. */
async function fileTail(path: string, bytes: number): Promise<string | undefined> {
  const file = await open(path, 'r').catch(() => undefined)
  if (!file) return undefined
  try {
    const { size } = await file.stat()
    const from = Math.max(0, size - bytes)
    const buffer = Buffer.alloc(size - from)
    await file.read(buffer, 0, buffer.length, from)
    const text = buffer.toString('utf8')
    return from === 0 ? text : text.slice(text.indexOf('\n') + 1)
  } finally {
    await file.close()
  }
}

/** The end of the diary of the session `id` of the project at `root`: in the session's checkout while it has one (a dirty one stays), else its record's. `undefined` when it cannot be read. */
export async function diaryEnd(root: string, id: string): Promise<AnyDiaryLine[] | undefined> {
  const folder = await folderOf(root, id).catch(() => undefined)
  const diary = folder ? join(liveDir(folder.path), logDiaryFile(id)) : (await sessionFiles(root, id).catch(() => undefined))?.diary
  const text = diary === undefined ? undefined : await fileTail(diary, DIARY_TAIL_BYTES)
  return text === undefined ? undefined : parseDiary(text)
}

/** Whether a diary's lines hold a call of a tool by its agent written at `since` or after, ISO 8601: what the agent did, past its words. */
export function actedIn(lines: readonly AnyDiaryLine[], since: string): boolean {
  const from = Date.parse(since)
  return lines.some(line => line.kind === 'action' && typeof line['at'] === 'string' && Date.parse(line['at']) >= from)
}

/**
 * Whether the agent of the session `id` did anything since `since`: a leg that failed before it called
 * a tool (its account refused, its program not started) never reached the work. `undefined` when
 * the diary cannot be read.
 */
export async function actedSince(root: string, id: string, since: string): Promise<boolean | undefined> {
  const lines = await diaryEnd(root, id)
  return lines === undefined ? undefined : actedIn(lines, since)
}
