import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { deletedIn } from './boards.js'
import { noteByHand } from './byhand.js'
import { BOARD_GAP, boardsOn, boundsOf, DESIGN_FILE, DESIGNS_DIR, DesignError, designJson, pagesIn, type Board, type Design } from './design.js'
import { FIRST_BOARDS, type FirstBoard } from './sizes.js'
import { designIn, writeDesignFile } from './write.js'

// A design a person starts themselves, as claude.ai's canvas starts one: an empty canvas, "Nothing
// here yet", and a first board of the size they choose (a laptop's window, a phone, a square, a
// letter page), blank. Then they ask the agent for what goes on it. A board added this way is the
// person's: `design.json` is noted as changed by hand, so the agent reads the design as it is
// before it writes it again.

/** A blank board's page: white, and nothing on it. */
export const BLANK_BOARD = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n</head>\n<body style="margin:0;background:#fff"></body>\n</html>\n'

/** The title a design a person starts has, until the agent gives it one. */
export const UNTITLED = 'Untitled design'

/** Start an empty design, today's, named after nothing yet: its folder, under a name no design of the project has. */
export async function newDesign(data: string, asked: string | undefined, now = new Date()): Promise<string> {
  const day = now.toISOString().slice(0, 10)
  const taken = new Set(await readdir(join(data, DESIGNS_DIR)).catch((): string[] => []))
  let folder = `${day}_untitled-design`
  for (let n = 2; taken.has(folder); n++) folder = `${day}_untitled-design-${n}`
  const design: Design = { title: UNTITLED, ...(asked !== undefined ? { asked } : {}), made: now.toISOString(), status: 'open', boards: [] }
  await writeDesignFile(data, folder, DESIGN_FILE, designJson(design))
  return folder
}

/** Add a blank board of a size a person chose to a design, right of its boards: the design as written, and the board. */
export async function addBlankBoard(data: string, folder: string, kind: FirstBoard, on?: string): Promise<{ design: Design; board: Board }> {
  const design = await designIn(data, folder)
  if (!design) throw new DesignError('No such design.')
  const page = on === undefined ? undefined : pagesIn(design).find(each => each.id === on)
  if (on !== undefined && !page) throw new DesignError('No such page.')
  const size = FIRST_BOARDS[kind]
  // A deleted board may come back, under its own name.
  const taken = new Set([...design.boards.map(each => each.file), ...Object.keys(await deletedIn(data, folder))])
  let file = `${kind}.html`
  for (let n = 2; taken.has(file); n++) file = `${kind}-${n}.html`
  // Right of the boards of its page.
  const beside = page ? boardsOn(design, page.id) : design.boards
  const all = boundsOf(beside)
  const board: Board = { file, title: size.title, x: beside.length === 0 ? 0 : all.x + all.w + BOARD_GAP, y: beside.length === 0 ? 0 : all.y, w: size.w, h: size.h, ...(design.pages && page ? { on: page.id } : {}) }
  const next: Design = { ...design, boards: [...design.boards, board] }
  await writeDesignFile(data, folder, file, BLANK_BOARD)
  await writeDesignFile(data, folder, DESIGN_FILE, designJson(next))
  await noteByHand(data, folder, DESIGN_FILE)
  return { design: next, board }
}
