import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DESIGN_FILE, DESIGNS_DIR, DesignError, isBoardFile, isDesignFolder, madeOf, MAX_BOARD_BYTES, parseDesign, type DesignRead } from './design.js'
import { owed, type Comment } from './thread.js'

// The designs of a project, read from its data (`data`, the project's directory in the person's
// folder): the page, the pane, the chat's card and the command all read them the same way.

/** A file of design `folder`: its path in the project's data. */
export const designPath = (data: string, folder: string, file?: string): string => (file === undefined ? join(data, DESIGNS_DIR, folder) : join(data, DESIGNS_DIR, folder, file))

/** One file of a design's folder, its text; none when there is no such file, or it weighs more than a board may. */
export async function readDesignFile(data: string, folder: string, file: string): Promise<string | undefined> {
  const path = designPath(data, folder, file)
  const size = await stat(path).then(s => (s.isFile() ? s.size : undefined)).catch(() => undefined)
  if (size === undefined || size > MAX_BOARD_BYTES) return undefined
  return readFile(path, 'utf8').catch(() => undefined)
}

/** The mark of one board's file, which changes when the file does; none when there is no such file. */
export async function boardMark(data: string, folder: string, file: string): Promise<string | undefined> {
  const found = await stat(designPath(data, folder, file)).catch(() => undefined)
  return found?.isFile() ? `${found.mtimeMs}:${found.size}` : undefined
}

/** One design's folder, read: its `design.json` and the boards written so far, each with a mark that changes when it does. */
export async function readDesign(data: string, folder: string): Promise<DesignRead> {
  const names = (await readdir(designPath(data, folder)).catch((): string[] => [])).filter(isBoardFile).sort()
  // In the order of their names, whichever is read first.
  const marks = await Promise.all(names.map(name => boardMark(data, folder, name)))
  const written: Record<string, string> = {}
  names.forEach((name, n) => {
    if (marks[n] !== undefined) written[name] = marks[n]
  })
  const json = await readDesignFile(data, folder, DESIGN_FILE)
  if (json === undefined) return { folder, error: 'Its design.json is not written yet.', written }
  try {
    return { folder, design: parseDesign(json), written, ...(await commentsCount(data, folder)) }
  } catch (err) {
    return { folder, error: err instanceof DesignError ? err.message : String(err), written }
  }
}

/**
 * Every design of the project, the newest first: by when it was made, to the second (two of one day
 * are told apart by their time, not their names); one with no design.json yet by its folder's date.
 */
export async function readDesigns(data: string): Promise<DesignRead[]> {
  const folders = (await readdir(join(data, DESIGNS_DIR)).catch((): string[] => [])).filter(isDesignFolder)
  const designs = await Promise.all(folders.map(folder => readDesign(data, folder)))
  return designs.sort((a, b) => madeOf(b).localeCompare(madeOf(a)) || b.folder.localeCompare(a.folder))
}

/** Whether design `folder` is there: its design.json, or a board of it, written. */
export const isThere = (read: DesignRead): boolean => read.design !== undefined || Object.keys(read.written).length > 0

/** How many comments a design has, and how many of its asks are owed an answer: none when it has none. */
async function commentsCount(data: string, folder: string): Promise<Pick<DesignRead, 'comments'>> {
  const json = await readFile(designPath(data, folder, 'comments.json'), 'utf8').catch(() => undefined)
  if (json === undefined) return {}
  try {
    const comments = JSON.parse(json) as Comment[]
    return Array.isArray(comments) && comments.length > 0 ? { comments: { all: comments.length, owed: comments.filter(owed).length } } : {}
  } catch {
    return {}
  }
}
