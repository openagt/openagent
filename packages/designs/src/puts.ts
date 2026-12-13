import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DESIGN_FILE, DESIGNS_DIR, isBoardFile, isDesignFolder } from './design.js'
import { designPath } from './read.js'
import { writeDesignFile } from './write.js'

// The files of a design its sessions put, and when, kept beside its boards (`puts.json`): what a
// session's chat draws a design's card by, under the step that ran while it was put. The chat
// cannot read it off the step's command: the page holds one line of a command, cut short, and a
// put stands anywhere in it, or in a script it runs.

/** The file of a design's folder that lists them. */
export const PUTS_FILE = 'puts.json'

/** One put of a design's file: the session that put it, and when. */
interface Put {
  session: string
  file: string
  at: string
}

/** One put of a session's: the design, the file of it, and when (ISO 8601). */
export interface SessionPut {
  folder: string
  file: string
  at: string
}

async function read(data: string, folder: string): Promise<Put[]> {
  const json = await readFile(designPath(data, folder, PUTS_FILE), 'utf8').catch(() => undefined)
  if (json === undefined) return []
  try {
    const kept: unknown = JSON.parse(json)
    if (!Array.isArray(kept)) return []
    return kept.filter((each): each is Put => typeof each === 'object' && each !== null && typeof each.session === 'string' && typeof each.at === 'string' && (each.file === DESIGN_FILE || (typeof each.file === 'string' && isBoardFile(each.file))))
  } catch {
    return []
  }
}

/** Note that `session` put `file` of design `folder`, now. */
export async function notePut(data: string, folder: string, file: string, session: string, now = new Date().toISOString()): Promise<void> {
  await writeDesignFile(data, folder, PUTS_FILE, `${JSON.stringify([...(await read(data, folder)), { session, file, at: now }], null, 2)}\n`)
}

/** Every file of the project's designs `session` put, the oldest first. */
export async function sessionPuts(data: string, session: string): Promise<SessionPut[]> {
  const folders = (await readdir(join(data, DESIGNS_DIR)).catch((): string[] => [])).filter(isDesignFolder)
  const puts = await Promise.all(folders.map(async folder => (await read(data, folder)).filter(put => put.session === session).map(put => ({ folder, file: put.file, at: put.at }))))
  return puts.flat().sort((a, b) => a.at.localeCompare(b.at))
}
