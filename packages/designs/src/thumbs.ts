import { createHash } from 'node:crypto'
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolveChromePath } from '@openagt/util-chrome'
import { withBridge } from './bridge.js'
import type { Board, DesignRead } from './design.js'
import { shootSmall, smallSize } from './picture.js'
import { boardMark, readDesignFile, readDesigns } from './read.js'
import { designIn } from './write.js'

// A board's small picture, for a design's card: the card shows a picture of each board at once,
// where it drew every board's page in a frame of its own, white for a second or three on every
// visit. A card asks for a board's picture as long as it shows it, in one of a few steps
// (`thumb-sides.ts`). A Chrome of this computer draws a board once per change of its file, of its
// size, or of the step asked, two at a time, and the picture is kept on this computer, outside the
// project's data, which is shared and exported: in `$XDG_CACHE_HOME/openagent/designs`
// (`~/.cache` when that is unset), as `<the data's folder, hashed>/<design>/<board's file>/<the
// file's mark>_<w>x<h>.png`, one per step asked of the board's newest file.

/** How many boards are drawn at a time: a Designs page of thirty boards starts two Chromes, not thirty. */
const AT_ONCE = 2

/** A board's small picture, a PNG in base64. `stale`: of the board as it was before, or of another size; the one asked for is being drawn. */
export interface Thumb {
  png: string
  stale?: true
}

/** What the pictures are kept and drawn with: a test gives its own. */
export interface ThumbsDeps {
  /** The folder the pictures are kept in. */
  cache?: string
  /** How a board is drawn small, its longest side `side` pixels at most. */
  shoot?: (html: string, board: Pick<Board, 'w' | 'h'>, side: number) => Promise<Buffer>
  /** Whether this computer has a Chrome to draw with. */
  chrome?: () => boolean
}

/** Where the pictures are kept on this computer: `$XDG_CACHE_HOME/openagent/designs`, or under `~/.cache`. */
export const thumbsDir = (env: NodeJS.ProcessEnv = process.env): string => join(env['XDG_CACHE_HOME'] || join(env['HOME'] || homedir(), '.cache'), 'openagent', 'designs')

/**
 * The file a board's picture is kept in: named by the mark of the board's file and the picture's
 * size, which the board's and the step asked say, so a change of any is another picture.
 */
const pictureName = (board: Pick<Board, 'w' | 'h'>, side: number, stamp: string): string => {
  const small = smallSize(board, side)
  return `${stamp.replace(/[^\w.]/g, '-')}_${small.w}x${small.h}.png`
}

/** The mark of the board's file a picture's name starts with: what is before its size. */
const markIn = (name: string): string => name.slice(0, name.lastIndexOf('_'))

/** The longest side of the picture a name says, in pixels. */
const sideIn = (name: string): number => Math.max(...name.slice(name.lastIndexOf('_') + 1, -'.png'.length).split('x').map(Number))

/** Of the other pictures kept of a board, the one nearest in size to `name`'s: shown until that one is drawn. */
function nearest(names: readonly string[], name: string): string | undefined {
  const off = (other: string) => Math.abs(Math.log(sideIn(other) / sideIn(name)))
  return names.filter(other => other.endsWith('.png') && other !== name).sort((a, b) => off(a) - off(b))[0]
}

const isThere = (path: string): Promise<boolean> => access(path).then(() => true, () => false)

/** A picture of a board: the board, the step it is drawn at, and where it is kept. */
interface Picture {
  folder: string
  board: Board
  side: number
  dir: string
  name: string
  path: string
}

/** Runs what it is given at most `most` at a time, the rest in the order asked. */
function atMost(most: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0
  const waiting: (() => void)[] = []
  return async task => {
    // One that waited is handed the place of the one that ended.
    if (running >= most) await new Promise<void>(go => waiting.push(go))
    else running++
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

/** The boards' small pictures of the projects of this computer, by each project's data (`data`). */
export function thumbs({ cache = thumbsDir(), shoot = shootSmall, chrome = () => resolveChromePath() !== undefined }: ThumbsDeps = {}) {
  const queued = atMost(AT_ONCE)
  /** The pictures asked for ahead, drawn one at a time: a picture a card asks for meanwhile waits behind one of these at most. */
  const behind = atMost(1)
  /** The pictures being drawn, and the ones that could not be, by their file. */
  const drawings = new Map<string, Promise<Buffer | undefined>>()
  /** The projects whose pictures of what is gone are being dropped, each with its round. */
  const tidying = new Map<string, Promise<void>>()

  const projectDir = (data: string): string => join(cache, createHash('sha256').update(data).digest('hex').slice(0, 16))

  /** A board of a design as it is now, and where its picture `side` long is kept; none when there is no such board, or its file is not written. */
  async function pictureOf(data: string, folder: string, file: string, side: number): Promise<Picture | undefined> {
    const board = (await designIn(data, folder).catch(() => undefined))?.boards.find(each => each.file === file)
    const stamp = board && (await boardMark(data, folder, file))
    if (!board || stamp === undefined) return undefined
    const dir = join(projectDir(data), folder, file)
    const name = pictureName(board, side, stamp)
    return { folder, board, side, dir, name, path: join(dir, name) }
  }

  /**
   * Draw a board, `side` long, and keep its picture in place of the ones kept of its file as it was
   * before; none when it could not be drawn. Once per picture, whoever asks: one being drawn is
   * waited for, one that could not be drawn is not tried again.
   */
  function draw(data: string, { folder, board, side, dir, name, path }: Picture): Promise<Buffer | undefined> {
    let drawing = drawings.get(path)
    if (!drawing) {
      drawing = queued(async () => {
        const html = await readDesignFile(data, folder, board.file)
        if (html === undefined) return undefined
        const png = await shoot(withBridge(html, undefined), board, side)
        await mkdir(dir, { recursive: true })
        // Whole, through a file beside it: a read meanwhile finds the picture, or none.
        const draft = `${path}.${process.pid}.writing`
        await writeFile(draft, png)
        await rename(draft, path)
        // The other steps of the file as it is now stay.
        for (const other of await readdir(dir)) if (other.endsWith('.png') && markIn(other) !== markIn(name)) await rm(join(dir, other), { force: true })
        return png
      }).catch(() => undefined)
      drawings.set(path, drawing)
      // Once drawn, it is read from its file.
      void drawing.then(png => png && drawings.delete(path))
    }
    return drawing
  }

  /** Drop the pictures of the designs and the boards that are gone. */
  async function prune(data: string, designs: readonly DesignRead[]): Promise<void> {
    const root = projectDir(data)
    const there = new Map(designs.map(each => [each.folder, each.written]))
    const names = (dir: string) => readdir(dir).catch((): string[] => [])
    for (const folder of await names(root)) {
      const written = there.get(folder)
      const gone = written ? (await names(join(root, folder))).filter(file => !Object.hasOwn(written, file)).map(file => join(folder, file)) : [folder]
      for (const each of gone) await rm(join(root, each), { recursive: true, force: true })
    }
  }

  /**
   * Drop the pictures of what the project no longer has: started when a picture is found missing,
   * as one is when something changed, and not waited for. One round at a time per project: asked
   * for meanwhile, it is the round under way.
   */
  function tidy(data: string): Promise<void> {
    let round = tidying.get(data)
    if (!round) {
      round = readDesigns(data)
        .then(designs => prune(data, designs))
        .finally(() => tidying.delete(data))
      tidying.set(data, round)
    }
    return round
  }

  /**
   * The picture of one board, its longest side `side` pixels at most. The one of the board as it is
   * now when it is kept; else it is drawn, and meanwhile the one kept nearest in size, of the board
   * as it was before or of another step, is answered, as `stale`, for the card to show at once:
   * asked again as `fresh`, the new one is waited for. Null when there is none to have: no such
   * board, its file not written, no Chrome on this computer, or it could not be drawn.
   */
  async function of(data: string, folder: string, file: string, side: number, fresh = false): Promise<Thumb | null> {
    const at = await pictureOf(data, folder, file, side)
    if (!at) return null
    const kept = await readFile(at.path).catch(() => undefined)
    if (kept) return { png: kept.toString('base64') }
    if (!chrome()) return null
    // The one kept nearest in size, read before the new one is drawn and the board's old ones dropped.
    const before = fresh ? undefined : nearest(await readdir(at.dir).catch((): string[] => []), at.name)
    const old = before === undefined ? undefined : await readFile(join(at.dir, before)).catch(() => undefined)
    void tidy(data).catch(() => {})
    const drawing = draw(data, at)
    if (old) return { png: old.toString('base64'), stale: true }
    const png = await drawing
    return png ? { png: png.toString('base64') } : null
  }

  /**
   * Draw the picture a card not shown yet will ask for, `side` long, when it is not kept, so it is
   * there when the card is: one at a time, in the order asked, behind the ones cards ask for. Settles
   * once it is there, or could not be drawn.
   */
  async function ahead(data: string, folder: string, file: string, side: number): Promise<void> {
    if (!chrome()) return
    const asked = await pictureOf(data, folder, file, side)
    if (!asked || (await isThere(asked.path))) return
    void tidy(data).catch(() => {})
    await behind(async () => {
      // The board as it is once its turn comes: it may have been rewritten, or drawn, meanwhile.
      const at = await pictureOf(data, folder, file, side)
      if (at && !(await isThere(at.path))) await draw(data, at)
    })
  }

  return { of, ahead, tidy }
}
