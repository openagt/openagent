import { readFile, rename } from 'node:fs/promises'
import { noteByHand } from './byhand.js'
import { boundsOf, DESIGN_FILE, DesignError, designJson, isBoardFile, type Board, type Design } from './design.js'
import { designPath } from './read.js'
import { designIn, writeDesignFile } from './write.js'

// What a person does to a design's boards from the canvas, beside editing what is in one: give a
// board another title, make a copy of one, delete one. Each is written into the design's
// `design.json`, which the agent writes too: so the agent is told, as it is of a board changed by
// hand (`byhand.ts`), and reads the design as it is now before it writes it again.
//
// A board deleted is kept beside the others, under a name that is no board's, with where it stood:
// so a delete is taken back (⌘Z on the canvas), the board and all that was said on it as they were.

/** The file of a design's folder that says which boards were deleted, each as its `design.json` had it, and where in the list. */
export const DELETED_FILE = 'deleted.json'
/** The name a deleted board's file is kept under. */
const keptAs = (file: string): string => `${file}.deleted`

/** How far right of the boards a copy stands. */
const GAP = 80
/** The longest title a board is given by hand. */
const MAX_TITLE = 120

const boardIn = (design: Design, file: string): Board => {
  const board = design.boards.find(each => each.file === file)
  if (!board) throw new DesignError('No such board.')
  return board
}

/** A design with one board's title changed. */
export function renamed(design: Design, file: string, title: string): Design {
  const said = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE)
  if (said === '') throw new DesignError('A board has a title.')
  boardIn(design, file)
  return { ...design, boards: design.boards.map(each => (each.file === file ? { ...each, title: said } : each)) }
}

/** A design with a copy of one board: right after it in the list, right of all the boards on the canvas, under a file name no board has. */
export function duplicated(design: Design, file: string): { design: Design; copy: Board } {
  const board = boardIn(design, file)
  const stem = file.replace(/\.html$/, '')
  const taken = new Set(design.boards.map(each => each.file))
  let name = `${stem}-copy.html`
  for (let n = 2; taken.has(name); n++) name = `${stem}-copy-${n}.html`
  const all = boundsOf(design.boards)
  const copy: Board = { ...board, file: name, title: `${board.title} copy`.slice(0, MAX_TITLE), x: all.x + all.w + GAP }
  const at = design.boards.indexOf(board) + 1
  return { design: { ...design, boards: [...design.boards.slice(0, at), copy, ...design.boards.slice(at)] }, copy }
}

/** A design without one of its boards, and where the board stood. Not its last board, not the one picked, not one its options are shown in. */
export function without(design: Design, file: string): { design: Design; board: Board; at: number } {
  const board = boardIn(design, file)
  if (design.boards.length === 1) throw new DesignError('A design keeps one board at least.')
  if (design.options?.some(option => option.board === file)) throw new DesignError("The design's options are shown in this board: it stays.")
  if (design.picked === file) throw new DesignError('This board is the one picked: pick another one first.')
  return { design: { ...design, boards: design.boards.filter(each => each !== board) }, board, at: design.boards.indexOf(board) }
}

interface Deleted {
  board: Board
  at: number
}

async function deletedIn(data: string, folder: string): Promise<Record<string, Deleted>> {
  const json = await readFile(designPath(data, folder, DELETED_FILE), 'utf8').catch(() => undefined)
  if (json === undefined) return {}
  try {
    const kept: unknown = JSON.parse(json)
    return typeof kept === 'object' && kept !== null ? Object.fromEntries(Object.entries(kept as Record<string, Deleted>).filter(([file, each]) => isBoardFile(file) && typeof each?.at === 'number' && typeof each.board === 'object')) : {}
  } catch {
    return {}
  }
}

const design = async (data: string, folder: string): Promise<Design> => {
  const found = await designIn(data, folder)
  if (!found) throw new DesignError('No such design.')
  return found
}

/** Write the design as a person changed its boards, and note it for the agent. */
async function put(data: string, folder: string, next: Design): Promise<Design> {
  await writeDesignFile(data, folder, DESIGN_FILE, designJson(next))
  await noteByHand(data, folder, DESIGN_FILE)
  return next
}

export const renameBoard = async (data: string, folder: string, file: string, title: string): Promise<Design> => put(data, folder, renamed(await design(data, folder), file, title))

export async function duplicateBoard(data: string, folder: string, file: string): Promise<{ design: Design; copy: Board }> {
  const made = duplicated(await design(data, folder), file)
  const html = await readFile(designPath(data, folder, file), 'utf8').catch(() => undefined)
  if (html === undefined) throw new DesignError('The board is not written yet.')
  await writeDesignFile(data, folder, made.copy.file, html)
  return { design: await put(data, folder, made.design), copy: made.copy }
}

export async function deleteBoard(data: string, folder: string, file: string): Promise<Design> {
  const { design: next, board, at } = without(await design(data, folder), file)
  // Its file first, if it is written: a board listed nowhere and still there would be nobody's.
  await rename(designPath(data, folder, file), designPath(data, folder, keptAs(file))).catch(() => {})
  await writeDesignFile(data, folder, DELETED_FILE, `${JSON.stringify({ ...(await deletedIn(data, folder)), [file]: { board, at } }, null, 2)}\n`)
  return put(data, folder, next)
}

/** Put a deleted board back: where it stood, as it was. */
export async function restoreBoard(data: string, folder: string, file: string): Promise<Design> {
  const was = await design(data, folder)
  const { [file]: kept, ...rest } = await deletedIn(data, folder)
  if (!kept || was.boards.some(each => each.file === file)) throw new DesignError('No such deleted board.')
  await rename(designPath(data, folder, keptAs(file)), designPath(data, folder, file)).catch(() => {})
  await writeDesignFile(data, folder, DELETED_FILE, `${JSON.stringify(rest, null, 2)}\n`)
  const at = Math.min(Math.max(0, kept.at), was.boards.length)
  return put(data, folder, { ...was, boards: [...was.boards.slice(0, at), { ...kept.board, file }, ...was.boards.slice(at)] })
}
