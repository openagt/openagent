import { createHash } from 'node:crypto'
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolveChromePath } from '@openagt/browser'
import { withBridge } from './bridge.js'
import type { Board, DesignRead } from './design.js'
import { shootSmall, smallSize } from './picture.js'
import { boardMark, readDesignFile, readDesigns } from './read.js'
import { designIn } from './write.js'

// A board's small picture, for a design's card: the card shows a picture of each board at once,
// where it drew every board's page in a frame of its own, white for a second or three on every
// visit. A Chrome of this computer draws a board once per change of its file, or of its size, two
// at a time, and the picture is kept on this computer, outside the project's data, which is shared
// and exported: in `$XDG_CACHE_HOME/openagent/designs` (`~/.cache` when that is unset), as
// `<the data's folder, hashed>/<design>/<board's file>/<the file's mark>_<w>x<h>.png`, a board's
// newest only.

/** How many boards are drawn at a time: a Designs page of thirty boards starts two Chromes, not thirty. */
const AT_ONCE = 2

/** A board's small picture, a PNG in base64. `stale`: of the board as it was before; the one of the board as it is now is being drawn. */
export interface Thumb {
  png: string
  stale?: true
}

/** What the pictures are kept and drawn with: a test gives its own. */
export interface ThumbsDeps {
  /** The folder the pictures are kept in. */
  cache?: string
  /** How a board is drawn small. */
  shoot?: (html: string, board: Pick<Board, 'w' | 'h'>) => Promise<Buffer>
  /** Whether this computer has a Chrome to draw with. */
  chrome?: () => boolean
}

/** Where the pictures are kept on this computer: `$XDG_CACHE_HOME/openagent/designs`, or under `~/.cache`. */
export const thumbsDir = (env: NodeJS.ProcessEnv = process.env): string => join(env['XDG_CACHE_HOME'] || join(env['HOME'] || homedir(), '.cache'), 'openagent', 'designs')

/** The file a board's picture is kept in: named by the mark of the board's file and the picture's size, which the board's says, so a change of either is another picture. */
const pictureName = (board: Pick<Board, 'w' | 'h'>, stamp: string): string => {
  const small = smallSize(board)
  return `${stamp.replace(/[^\w.]/g, '-')}_${small.w}x${small.h}.png`
}

const isThere = (path: string): Promise<boolean> => access(path).then(() => true, () => false)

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
  /** The pictures being drawn, and the ones that could not be, by their file. */
  const drawings = new Map<string, Promise<Buffer | undefined>>()
  /** The projects whose missing pictures are being drawn, each with its round. */
  const warming = new Map<string, Promise<void>>()

  const projectDir = (data: string): string => join(cache, createHash('sha256').update(data).digest('hex').slice(0, 16))

  /**
   * Draw a board, and keep its picture in place of the one kept before; none when it could not be
   * drawn. Once per picture, whoever asks: one being drawn is waited for, one that could not be
   * drawn is not tried again.
   */
  function draw(data: string, folder: string, board: Board, stamp: string): Promise<Buffer | undefined> {
    const dir = join(projectDir(data), folder, board.file)
    const name = pictureName(board, stamp)
    const path = join(dir, name)
    let drawing = drawings.get(path)
    if (!drawing) {
      drawing = queued(async () => {
        const html = await readDesignFile(data, folder, board.file)
        if (html === undefined) return undefined
        const png = await shoot(withBridge(html, undefined), board)
        await mkdir(dir, { recursive: true })
        // Whole, through a file beside it: a read meanwhile finds the picture, or none.
        const draft = `${path}.${process.pid}.writing`
        await writeFile(draft, png)
        await rename(draft, path)
        for (const other of await readdir(dir)) if (other.endsWith('.png') && other !== name) await rm(join(dir, other), { force: true })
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
   * Draw the pictures the project's boards have none of, the newest design's first: started when one
   * is found missing, and not waited for, so the cards not shown yet have theirs when they are. One
   * at a time, so a picture a card asks for meanwhile waits behind one of these at most; and one
   * round at a time per project: asked for meanwhile, it is the round under way.
   */
  function warm(data: string): Promise<void> {
    let round = warming.get(data)
    if (!round) {
      round = missing(data).finally(() => warming.delete(data))
      warming.set(data, round)
    }
    return round
  }

  /** One round: every picture the project misses, drawn, and those of what is gone dropped. */
  async function missing(data: string): Promise<void> {
    if (!chrome()) return
    const designs = await readDesigns(data)
    await prune(data, designs)
    for (const { folder, design, written } of designs) {
      for (const board of design?.boards ?? []) {
        const stamp = written[board.file]
        if (stamp !== undefined && !(await isThere(join(projectDir(data), folder, board.file, pictureName(board, stamp))))) await draw(data, folder, board, stamp)
      }
    }
  }

  /**
   * The picture of one board. The one of the board as it is now when it is kept; else it is drawn,
   * and meanwhile the one kept of the board as it was before is answered, as `stale`, for the card
   * to show at once: asked again as `fresh`, the new one is waited for. Null when there is none to
   * have: no such board, its file not written, no Chrome on this computer, or it could not be drawn.
   */
  async function of(data: string, folder: string, file: string, fresh = false): Promise<Thumb | null> {
    const board = (await designIn(data, folder).catch(() => undefined))?.boards.find(each => each.file === file)
    const stamp = board && (await boardMark(data, folder, file))
    if (!board || stamp === undefined) return null
    const dir = join(projectDir(data), folder, file)
    const kept = await readFile(join(dir, pictureName(board, stamp))).catch(() => undefined)
    if (kept) return { png: kept.toString('base64') }
    if (!chrome()) return null
    // The one kept of the board as it was, read before the new one is drawn in its place.
    const before = fresh ? undefined : (await readdir(dir).catch((): string[] => [])).find(name => name.endsWith('.png'))
    const old = before === undefined ? undefined : await readFile(join(dir, before)).catch(() => undefined)
    void warm(data).catch(() => {})
    const drawing = draw(data, folder, board, stamp)
    if (old) return { png: old.toString('base64'), stale: true }
    const png = await drawing
    return png ? { png: png.toString('base64') } : null
  }

  return { of, warm }
}
