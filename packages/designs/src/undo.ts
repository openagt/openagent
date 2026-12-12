import { readdir, readFile, rm } from 'node:fs/promises'
import { DESIGN_FILE, DesignError, designJson, isBoardFile, parseDesign, type Design } from './design.js'
import { designPath, readDesignFile } from './read.js'
import { completeDesign, designIn, writeDesignFile } from './write.js'

// The boards of a design as they were before a person asked the agent: kept in a folder beside the
// design's comments (`comments/<id>/<n>/before`), its `design.json` and each board written then.
// Undo puts them back, having kept the boards as the agent left them (`…/after`), so the undo can be
// taken back. Where the design stands, a person's pick, is not the agent's work: it stays as it is.

/** The folder a word's boards are kept in, of the two: as they were before it, and as they were when its answer was undone. */
export const keptIn = (kept: string, which: 'before' | 'after'): string => `${kept}/${which}`

/** Whether `kept` is a folder this module keeps boards in: `comments/<comment>/<n>`, nothing a page could aim elsewhere. */
export const isKept = (kept: unknown): kept is string => typeof kept === 'string' && /^comments\/[\w-]+\/\d+$/.test(kept)

/** Keep the design's `design.json` and every board written, as they are now, in `dir` of its folder, in place of what `dir` held. */
export async function keepBoards(data: string, folder: string, dir: string): Promise<void> {
  const design = await designIn(data, folder)
  if (!design) throw new DesignError(`design ${folder} has no ${DESIGN_FILE}`)
  await rm(designPath(data, folder, dir), { recursive: true, force: true })
  await writeDesignFile(data, folder, `${dir}/${DESIGN_FILE}`, designJson(design))
  for (const board of design.boards) {
    const html = await readDesignFile(data, folder, board.file)
    if (html !== undefined) await writeDesignFile(data, folder, `${dir}/${board.file}`, html)
  }
}

/** What `dir` keeps: the design as it was, and each board's HTML by its file. None when nothing is kept there. */
async function keptBoards(data: string, folder: string, dir: string): Promise<{ design: Design; boards: Map<string, string> } | undefined> {
  const json = await readFile(designPath(data, folder, `${dir}/${DESIGN_FILE}`), 'utf8').catch(() => undefined)
  if (json === undefined) return undefined
  const design = parseDesign(json)
  const names = (await readdir(designPath(data, folder, dir)).catch((): string[] => [])).filter(isBoardFile)
  const boards = new Map<string, string>()
  for (const name of names) boards.set(name, await readFile(designPath(data, folder, `${dir}/${name}`), 'utf8'))
  return { design, boards }
}

/**
 * Put the boards back as `dir` keeps them: which boards the design has, where each is, and each
 * one's HTML. A board the same as kept is not written again, so it reads as unchanged. Where the
 * design stands stays as it is now. Throws a {@link DesignError} when nothing is kept there.
 */
export async function putBack(data: string, folder: string, dir: string, now: Date = new Date()): Promise<Design> {
  const kept = await keptBoards(data, folder, dir)
  const present = await designIn(data, folder)
  if (!kept || !present) throw new DesignError('The boards were not kept before this ask: there is nothing to put back.')
  const { status: _status, picked: _picked, pr: _pr, ...was } = kept.design
  const next = completeDesign(was, present, { now: now.toISOString() })
  for (const [file, html] of kept.boards) if ((await readDesignFile(data, folder, file)) !== html) await writeDesignFile(data, folder, file, html)
  await writeDesignFile(data, folder, DESIGN_FILE, designJson(next))
  return next
}

/** Whether the boards are now as `dir` keeps them: the same boards in the same places, each with the same HTML. */
export async function asKept(data: string, folder: string, dir: string): Promise<boolean> {
  const kept = await keptBoards(data, folder, dir)
  const present = await designIn(data, folder)
  if (!kept || !present) return false
  if (JSON.stringify(kept.design.boards) !== JSON.stringify(present.boards) || JSON.stringify(kept.design.options ?? null) !== JSON.stringify(present.options ?? null)) return false
  for (const board of present.boards) if ((await readDesignFile(data, folder, board.file)) !== kept.boards.get(board.file)) return false
  return true
}
