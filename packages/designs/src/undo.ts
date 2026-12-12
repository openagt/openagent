import { readdir, readFile, rm } from 'node:fs/promises'
import { diff3Merge } from 'node-diff3'
import { DESIGN_FILE, DesignError, designJson, isBoardFile, parseDesign, type Board, type Design, type DesignOption } from './design.js'
import { noteByHand } from './byhand.js'
import { designPath, readDesignFile } from './read.js'
import { completeDesign, designIn, writeDesignFile } from './write.js'

// The boards of a design around one answer of the agent's: as they were before the person's word
// it answers (`comments/<id>/<n>/before`) and as they were when it answered (`…/after`), each its
// `design.json` and every board written then, kept beside the design's comments. Undo takes that
// answer's own change back out of the boards as they are now, and Redo puts it in again: what was
// changed since, by a later answer or by hand, stays. Where the design stands, a person's pick, is
// not the agent's work: it stays as it is.

/** The folder a word's boards are kept in, of the two: as they were before it, and as they were when the agent answered it. */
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

/** The boards as `dir` keeps them: the design as it was, and each board's HTML by its file. None when nothing is kept there. */
interface Kept {
  design: Design
  boards: Map<string, string>
}

async function keptBoards(data: string, folder: string, dir: string): Promise<Kept | undefined> {
  const json = await readFile(designPath(data, folder, `${dir}/${DESIGN_FILE}`), 'utf8').catch(() => undefined)
  if (json === undefined) return undefined
  const design = parseDesign(json)
  const names = (await readdir(designPath(data, folder, dir)).catch((): string[] => [])).filter(isBoardFile)
  const boards = new Map<string, string>()
  for (const name of names) boards.set(name, await readFile(designPath(data, folder, `${dir}/${name}`), 'utf8'))
  return { design, boards }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * A list of things with keys (boards by their file, options by their id) with the change from
 * `from` to `to` carried onto `now`: what it added is added, what it took out is taken out, and of
 * what it changed, each field still as `from` had it becomes as `to` has it. A field changed since
 * stays as it is now.
 */
function carryList<T extends object>(from: readonly T[], to: readonly T[], now: readonly T[], key: (each: T) => string): T[] {
  const was = new Map(from.map(each => [key(each), each]))
  const will = new Map(to.map(each => [key(each), each]))
  const next: T[] = []
  for (const each of now) {
    const k = key(each)
    const a = was.get(k)
    const b = will.get(k)
    if (a && !b) continue
    if (!a || !b) {
      next.push(each)
      continue
    }
    const fields = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof T>
    const carried = { ...each }
    for (const field of fields) {
      if (same(a[field], b[field]) || !same(each[field], a[field])) continue
      if (b[field] === undefined) delete carried[field]
      else carried[field] = b[field]
    }
    next.push(carried)
  }
  // What the change added, where it stood among the others.
  to.forEach((each, at) => {
    if (!was.has(key(each)) && !next.some(other => key(other) === key(each))) next.splice(Math.min(at, next.length), 0, each)
  })
  return next
}

/** A board's HTML with the change from `from` to `to` carried onto it, line by line; none when a change since is in the same lines. */
export function carryHtml(from: string, to: string, now: string): string | undefined {
  if (now === from) return to
  if (now === to || from === to) return now
  const regions = diff3Merge(now.split('\n'), from.split('\n'), to.split('\n'), { excludeFalseConflicts: true })
  if (regions.some(region => region.conflict)) return undefined
  return regions.flatMap(region => region.ok ?? []).join('\n')
}

/**
 * Carry the change the agent made between the boards kept in `fromDir` and those in `toDir` onto
 * the boards as they are now: from before to after puts an answer in, from after to before takes
 * it out. Every other change stays: a later answer's, a person's by hand. The boards it writes are
 * noted as changed by hand, so the agent reads them again before it writes over them. Throws a
 * {@link DesignError}, and writes nothing, when nothing is kept, or a change since is in the same
 * lines of a board.
 */
export async function carry(data: string, folder: string, fromDir: string, toDir: string, now: Date = new Date()): Promise<Design> {
  const [from, to, present] = await Promise.all([keptBoards(data, folder, fromDir), keptBoards(data, folder, toDir), designIn(data, folder)])
  if (!from || !to || !present) throw new DesignError('The boards were not kept around this answer: there is nothing to take back.')
  const boards = carryList<Board>(from.design.boards, to.design.boards, present.boards, board => board.file)
  const options = carryList<DesignOption>(from.design.options ?? [], to.design.options ?? [], present.options ?? [], option => option.id).filter(option => boards.some(board => board.file === option.board))
  const title = present.title === from.design.title ? to.design.title : present.title
  const writes: [string, string][] = []
  for (const board of boards) {
    const was = from.boards.get(board.file)
    const will = to.boards.get(board.file)
    if (will === undefined || was === will) continue
    const html = await readDesignFile(data, folder, board.file)
    const next = html === undefined || was === undefined ? will : carryHtml(was, will, html)
    if (next === undefined) throw new DesignError(`${board.title} was changed since in the same places: undo that change first.`)
    if (next !== html) writes.push([board.file, next])
  }
  const { status: _status, picked: _picked, pr: _pr, options: _options, ...rest } = present
  const next = completeDesign({ ...rest, title, boards, ...(options.length > 0 ? { options } : {}) }, present, { now: now.toISOString() })
  for (const [file, html] of writes) {
    await writeDesignFile(data, folder, file, html)
    await noteByHand(data, folder, file, now.toISOString())
  }
  await writeDesignFile(data, folder, DESIGN_FILE, designJson(next))
  return next
}
