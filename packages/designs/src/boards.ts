import { readFile, rename } from 'node:fs/promises'
import { noteByHand } from './byhand.js'
import { boardsOn, boundsOf, DESIGN_FILE, DesignError, designJson, isBoardFile, pageOf, type Board, type Design } from './design.js'
import { designPath } from './read.js'
import { designIn, writeDesignFile } from './write.js'

// What a person does to a design's boards from the canvas, beside editing what is in one: give a
// board another title, make a copy of one, delete one. Each is written into the design's
// `design.json`, which the agent writes too: so the agent is told, as it is of a board changed by
// hand (`byhand.ts`), and reads the design as it is now before it writes it again.
//
// A board deleted is kept beside the others, under a name that is no board's, with where it stood:
// so a delete is taken back (⌘Z on the canvas), the board and all that was said on it as they were.
// A page's boards are kept the same way when the page is deleted (`pages.ts`).

/** The file of a design's folder that says which boards were deleted, each as its `design.json` had it, and where in the list. */
export const DELETED_FILE = 'deleted.json'
/** The name a deleted board's file is kept under. */
const keptAs = (file: string): string => `${file}.deleted`

/** How far right of the boards a copy stands. */
const GAP = 80
/** The longest title a board, or a page, is given by hand. */
export const MAX_TITLE = 120

const boardIn = (design: Design, file: string): Board => {
  const board = design.boards.find(each => each.file === file)
  if (!board) throw new DesignError('No such board.')
  return board
}

/** A title as typed, tidied: its spaces single, none around it, no longer than a title is. */
export const titleSaid = (title: string): string => title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE)

/** A design with one board's title changed. */
export function renamed(design: Design, file: string, title: string): Design {
  const said = titleSaid(title)
  if (said === '') throw new DesignError('A board has a title.')
  boardIn(design, file)
  return { ...design, boards: design.boards.map(each => (each.file === file ? { ...each, title: said } : each)) }
}

/** The file name a copy of a board takes: its own with "-copy", and a number when that is taken. */
export function copyName(file: string, taken: ReadonlySet<string>): string {
  const stem = file.replace(/\.html$/, '')
  let name = `${stem}-copy.html`
  for (let n = 2; taken.has(name); n++) name = `${stem}-copy-${n}.html`
  return name
}

/** A design with a copy of one board: right after it in the list, right of all the boards of its page on the canvas, under a file name no board has, nor a deleted one that may come back (`kept`). */
export function duplicated(design: Design, file: string, kept: readonly string[] = []): { design: Design; copy: Board } {
  const board = boardIn(design, file)
  const all = boundsOf(boardsOn(design, pageOf(design, board).id))
  const copy: Board = { ...board, file: copyName(file, new Set([...design.boards.map(each => each.file), ...kept])), title: `${board.title} copy`.slice(0, MAX_TITLE), x: all.x + all.w + GAP }
  const at = design.boards.indexOf(board) + 1
  return { design: { ...design, boards: [...design.boards.slice(0, at), copy, ...design.boards.slice(at)] }, copy }
}

/** A design without one of its boards, and where the board stood. Not its last board, not the one picked, not one its options are shown in. */
export function without(design: Design, file: string): { design: Design; board: Board; at: number } {
  const board = boardIn(design, file)
  if (design.boards.length === 1) throw new DesignError('A design needs at least one board.')
  if (design.options?.some(option => option.board === file)) throw new DesignError("This board shows the design's options: it cannot be deleted.")
  if (design.picked === file) throw new DesignError('This board is picked: pick another one before you delete it.')
  return { design: { ...design, boards: design.boards.filter(each => each !== board) }, board, at: design.boards.indexOf(board) }
}

/** A deleted board, as it is kept: as its `design.json` had it, and where in the list. */
export interface Deleted {
  board: Board
  at: number
}

/** The deleted boards of design `folder` that may come back, by their files. */
export async function deletedIn(data: string, folder: string): Promise<Record<string, Deleted>> {
  const json = await readFile(designPath(data, folder, DELETED_FILE), 'utf8').catch(() => undefined)
  if (json === undefined) return {}
  try {
    const kept: unknown = JSON.parse(json)
    return typeof kept === 'object' && kept !== null ? Object.fromEntries(Object.entries(kept as Record<string, Deleted>).filter(([file, each]) => isBoardFile(file) && typeof each?.at === 'number' && typeof each.board === 'object')) : {}
  } catch {
    return {}
  }
}

/** Keep deleted boards beside the others: each one's file under a name that is no board's, and where it stood. */
export async function keepDeleted(data: string, folder: string, gone: readonly Deleted[]): Promise<void> {
  // Its file first, if it is written: a board listed nowhere and still there would be nobody's.
  for (const { board } of gone) await rename(designPath(data, folder, board.file), designPath(data, folder, keptAs(board.file))).catch(() => {})
  await writeDesignFile(data, folder, DELETED_FILE, `${JSON.stringify({ ...(await deletedIn(data, folder)), ...Object.fromEntries(gone.map(each => [each.board.file, each])) }, null, 2)}\n`)
}

/** Take deleted boards out of what is kept, their files boards' again: each as it was, and where it stood. None for one that is not kept. */
export async function takeDeleted(data: string, folder: string, files: readonly string[]): Promise<Deleted[]> {
  const kept = await deletedIn(data, folder)
  const back = files.flatMap(file => (kept[file] ? [{ board: { ...kept[file].board, file }, at: kept[file].at }] : []))
  if (back.length === 0) return []
  for (const { board } of back) await rename(designPath(data, folder, keptAs(board.file)), designPath(data, folder, board.file)).catch(() => {})
  await writeDesignFile(data, folder, DELETED_FILE, `${JSON.stringify(Object.fromEntries(Object.entries(kept).filter(([file]) => !files.includes(file))), null, 2)}\n`)
  return back
}

/** Boards with deleted ones among them again, each where it stood. */
export function withDeleted(boards: readonly Board[], back: readonly Deleted[]): Board[] {
  const next = [...boards]
  // The first in the list first: each then finds the ones before it where they were.
  for (const { board, at } of [...back].sort((a, b) => a.at - b.at)) next.splice(Math.min(Math.max(0, at), next.length), 0, board)
  return next
}

/** Design `folder`, as it is now. */
export async function designAt(data: string, folder: string): Promise<Design> {
  const found = await designIn(data, folder)
  if (!found) throw new DesignError('No such design.')
  return found
}

/** Write the design as a person changed its boards or its pages, and note it for the agent. */
export async function writeByHand(data: string, folder: string, next: Design): Promise<Design> {
  await writeDesignFile(data, folder, DESIGN_FILE, designJson(next))
  await noteByHand(data, folder, DESIGN_FILE)
  return next
}

export const renameBoard = async (data: string, folder: string, file: string, title: string): Promise<Design> => writeByHand(data, folder, renamed(await designAt(data, folder), file, title))

export async function duplicateBoard(data: string, folder: string, file: string): Promise<{ design: Design; copy: Board }> {
  const made = duplicated(await designAt(data, folder), file, Object.keys(await deletedIn(data, folder)))
  const html = await readFile(designPath(data, folder, file), 'utf8').catch(() => undefined)
  if (html === undefined) throw new DesignError('The board is not written yet.')
  await writeDesignFile(data, folder, made.copy.file, html)
  return { design: await writeByHand(data, folder, made.design), copy: made.copy }
}

export async function deleteBoard(data: string, folder: string, file: string): Promise<Design> {
  const { design: next, board, at } = without(await designAt(data, folder), file)
  await keepDeleted(data, folder, [{ board, at }])
  return writeByHand(data, folder, next)
}

/** Put a deleted board back: where it stood, as it was. */
export async function restoreBoard(data: string, folder: string, file: string): Promise<Design> {
  const was = await designAt(data, folder)
  const back = was.boards.some(each => each.file === file) ? [] : await takeDeleted(data, folder, [file])
  if (back.length === 0) throw new DesignError('Could not find the deleted board.')
  return writeByHand(data, folder, { ...was, boards: withDeleted(was.boards, back) })
}
