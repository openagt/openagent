import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { boardShort, DESIGN_FILE, DESIGNS_DIR, DesignError, designJson, designOf, parseDesign, type Design } from './design.js'

// How a design's files are written in a checkout: whole, through a file beside it renamed over it,
// so a page reading the folder meanwhile reads the old file or the new one, never half of one.

/** Write one file of a design's folder, whole, making the folder when it is new. */
export async function writeDesignFile(root: string, folder: string, file: string, content: string): Promise<void> {
  const path = join(root, DESIGNS_DIR, folder, file)
  await mkdir(dirname(path), { recursive: true })
  const draft = `${path}.${process.pid}.writing`
  await writeFile(draft, content)
  await rename(draft, path)
}

/** The design in a checkout's folder, as its `design.json` says it; none when there is none. Throws a {@link DesignError} for one that is wrong. */
export async function designIn(root: string, folder: string): Promise<Design | undefined> {
  const json = await readFile(join(root, DESIGNS_DIR, folder, DESIGN_FILE), 'utf8').catch(() => undefined)
  return json === undefined ? undefined : parseDesign(json)
}

/** What a session writing a design's `design.json` is: its id, and who asked for its work. */
export interface Writer {
  session?: string
  asked?: string
  now: string
}

/**
 * A `design.json` as an agent put it, completed: who asked, the session and when it was made,
 * where it says none, from the design it replaces, else from whoever writes it; and where it
 * stands, which a person picks: kept from the design it replaces, unless this one says it.
 */
export function completeDesign(put: unknown, was: Design | undefined, writer: Writer): Design {
  const design = designOf(put)
  const said = (put as Record<string, unknown>)['status'] !== undefined
  const asked = design.asked ?? was?.asked ?? writer.asked
  const session = design.session ?? was?.session ?? writer.session
  const kept = !said && was ? { status: was.status, ...(was.picked !== undefined ? { picked: was.picked } : {}), ...(was.pr !== undefined ? { pr: was.pr } : {}) } : {}
  const merged: Design = { ...design, ...kept }
  // A pick kept from before names a board this design may no longer have.
  if (merged.picked !== undefined && !merged.boards.some(board => board.file === merged.picked)) {
    delete merged.picked
    if (merged.status === 'picked') merged.status = 'open'
  }
  return {
    title: merged.title,
    ...(asked !== undefined ? { asked } : {}),
    ...(session !== undefined ? { session } : {}),
    made: design.made ?? was?.made ?? writer.now,
    status: merged.status,
    ...(merged.picked !== undefined ? { picked: merged.picked } : {}),
    ...(merged.pr !== undefined ? { pr: merged.pr } : {}),
    boards: merged.boards,
  }
}

/** The board of a design a word names: its file, its file without `.html`, its title, or its short name ("D"), any case. */
export function boardNamed(design: Design, word: string): string | undefined {
  const asked = word.trim().toLowerCase()
  const board = design.boards.find(each => [each.file, each.file.replace(/\.html$/, ''), each.title, boardShort(each)].some(name => name.toLowerCase() === asked))
  return board?.file
}

/** Pick one board of the design in a checkout's folder: it is picked, and the design says so. Answers the design as written. */
export async function pickBoard(root: string, folder: string, word: string): Promise<Design> {
  const design = await designIn(root, folder)
  if (!design) throw new DesignError(`${DESIGNS_DIR}/${folder} has no ${DESIGN_FILE}`)
  const picked = boardNamed(design, word)
  if (picked === undefined) throw new DesignError(`${word} is none of the boards of ${DESIGNS_DIR}/${folder}: ${design.boards.map(board => board.file).join(', ')}`)
  const { pr: _built, ...rest } = design
  const next: Design = { ...rest, status: 'picked', picked }
  await writeDesignFile(root, folder, DESIGN_FILE, designJson(next))
  return next
}

/** Say the design in a checkout's folder is built, by the pull request at `pr`. Answers the design as written. */
export async function markBuilt(root: string, folder: string, pr: string): Promise<Design> {
  const design = await designIn(root, folder)
  if (!design) throw new DesignError(`${DESIGNS_DIR}/${folder} has no ${DESIGN_FILE}`)
  if (!/^https?:\/\//.test(pr)) throw new DesignError(`${pr} is no pull request's address`)
  const next: Design = { ...design, status: 'built', pr }
  await writeDesignFile(root, folder, DESIGN_FILE, designJson(next))
  return next
}
