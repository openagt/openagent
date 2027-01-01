import { readFile } from 'node:fs/promises'
import { copyName, designAt, keepDeleted, takeDeleted, titleSaid, withDeleted, writeByHand, type Deleted } from './boards.js'
import { boardsOn, DesignError, isPageId, MAX_PAGES, pageOf, pagesIn, type Board, type CanvasPage, type Design } from './design.js'
import { designPath } from './read.js'
import { writeDesignFile } from './write.js'

// What a person does to a design's pages from the Pages menu: add one, give one another title,
// copy one with its boards, move one in their order, delete one with its boards. Each is written
// into the design's `design.json` as a change of its boards is (`boards.ts`), and the agent told.
//
// A page deleted is kept, its boards as deleted boards are: so a delete is taken back (⌘Z), the
// page and its boards where they were.

/** The file of a design's folder that says which pages were deleted, each as its `design.json` had it, where in their order, and its boards, by their files. */
export const DELETED_PAGES_FILE = 'deleted-pages.json'

interface DeletedPage {
  page: CanvasPage
  at: number
  boards: string[]
}

type Paged = Design & { pages: CanvasPage[] }

/**
 * A design with its pages named, and each board saying its own: what every change of the pages
 * starts from, so no board changes page when their order does.
 */
export function paged(design: Design): Paged {
  const { boards, options, ...head } = design
  return { ...head, pages: pagesIn(design), boards: boards.map(board => ({ ...board, on: pageOf(design, board).id })), ...(options ? { options } : {}) }
}

const pageIn = (design: Paged, id: string): CanvasPage => {
  const page = design.pages.find(each => each.id === id)
  if (!page) throw new DesignError('No such page.')
  return page
}

/** An id for a new page, which no page has, nor a deleted one that may come back (`kept`). */
function freeId(design: Paged, kept: readonly string[]): string {
  if (design.pages.length >= MAX_PAGES) throw new DesignError(`A design has ${MAX_PAGES} pages at most.`)
  const taken = new Set([...design.pages.map(page => page.id), ...kept])
  let n = design.pages.length + 1
  while (taken.has(`page-${n}`)) n++
  return `page-${n}`
}

/** A design with one more page, the last, with no board: "Page N", by the first number from how many it has then that no page is titled by. */
export function added(design: Design, kept: readonly string[] = []): { design: Design; page: CanvasPage } {
  const was = paged(design)
  let n = was.pages.length + 1
  while (was.pages.some(page => page.title === `Page ${n}`)) n++
  const page = { id: freeId(was, kept), title: `Page ${n}` }
  return { design: { ...was, pages: [...was.pages, page] }, page }
}

/** A design with one page's title changed. */
export function renamedPage(design: Design, id: string, title: string): Design {
  const was = paged(design)
  const said = titleSaid(title)
  if (said === '') throw new DesignError('A page has a title.')
  pageIn(was, id)
  return { ...was, pages: was.pages.map(page => (page.id === id ? { ...page, title: said } : page)) }
}

/** A design with a copy of one page right after it, and of its boards: each where it stands, under a file name no board has (`copies`, by the file copied). */
export function duplicatedPage(design: Design, id: string, kept: readonly string[] = []): { design: Design; page: CanvasPage; copies: Record<string, string> } {
  const was = paged(design)
  const from = pageIn(was, id)
  const page = { id: freeId(was, kept), title: titleSaid(`${from.title} copy`) }
  const taken = new Set(was.boards.map(board => board.file))
  const boards: Board[] = boardsOn(was, id).map(board => {
    const file = copyName(board.file, taken)
    taken.add(file)
    return { ...board, file, on: page.id }
  })
  const at = was.pages.indexOf(from) + 1
  return {
    design: { ...was, pages: [...was.pages.slice(0, at), page, ...was.pages.slice(at)], boards: [...was.boards, ...boards] },
    page,
    copies: Object.fromEntries(boardsOn(was, id).map((board, n) => [board.file, boards[n]!.file])),
  }
}

/** A design with one page at another place in their order: `to`, counted from 0. */
export function movedPage(design: Design, id: string, to: number): Design {
  const was = paged(design)
  const page = pageIn(was, id)
  const rest = was.pages.filter(each => each !== page)
  const at = Math.min(Math.max(0, Math.round(to)), rest.length)
  return { ...was, pages: [...rest.slice(0, at), page, ...rest.slice(at)] }
}

/** A design without one of its pages and the page's boards, and where each stood. Not its last page, nor one with the board picked, or one its options are shown in. */
export function withoutPage(design: Design, id: string): { design: Design; page: CanvasPage; at: number; boards: Deleted[] } {
  const was = paged(design)
  const page = pageIn(was, id)
  if (was.pages.length === 1) throw new DesignError('A design needs at least one page.')
  const gone = boardsOn(was, id)
  if (was.options?.some(option => gone.some(board => board.file === option.board))) throw new DesignError("A board of this page shows the design's options: the page cannot be deleted.")
  if (gone.some(board => board.file === was.picked)) throw new DesignError('A board of this page is picked: pick another one before you delete the page.')
  return {
    design: { ...was, pages: was.pages.filter(each => each !== page), boards: was.boards.filter(board => !gone.includes(board)) },
    page,
    at: was.pages.indexOf(page),
    boards: gone.map(board => ({ board, at: was.boards.indexOf(board) })),
  }
}

async function deletedIn(data: string, folder: string): Promise<Record<string, DeletedPage>> {
  const json = await readFile(designPath(data, folder, DELETED_PAGES_FILE), 'utf8').catch(() => undefined)
  if (json === undefined) return {}
  try {
    const kept: unknown = JSON.parse(json)
    return typeof kept === 'object' && kept !== null ? Object.fromEntries(Object.entries(kept as Record<string, DeletedPage>).filter(([id, each]) => isPageId(id) && typeof each?.at === 'number' && each.page?.id === id && typeof each.page.title === 'string' && Array.isArray(each.boards))) : {}
  } catch {
    return {}
  }
}

const writeDeleted = (data: string, folder: string, kept: Record<string, DeletedPage>): Promise<void> => writeDesignFile(data, folder, DELETED_PAGES_FILE, `${JSON.stringify(kept, null, 2)}\n`)

/** Add a page to a design, the last: answers the page's id. */
export async function addPage(data: string, folder: string): Promise<{ design: Design; page: string }> {
  const made = added(await designAt(data, folder), Object.keys(await deletedIn(data, folder)))
  return { design: await writeByHand(data, folder, made.design), page: made.page.id }
}

export const renamePage = async (data: string, folder: string, id: string, title: string): Promise<Design> => writeByHand(data, folder, renamedPage(await designAt(data, folder), id, title))

/** Make a copy of a page, its boards' files with it: answers the copy's id. */
export async function duplicatePage(data: string, folder: string, id: string): Promise<{ design: Design; page: string }> {
  const made = duplicatedPage(await designAt(data, folder), id, Object.keys(await deletedIn(data, folder)))
  const copies = await Promise.all(Object.entries(made.copies).map(async ([from, to]) => ({ to, html: await readFile(designPath(data, folder, from), 'utf8').catch(() => undefined) })))
  for (const { to, html } of copies) {
    if (html === undefined) throw new DesignError('A board of this page is not written yet.')
    await writeDesignFile(data, folder, to, html)
  }
  return { design: await writeByHand(data, folder, made.design), page: made.page.id }
}

export const movePage = async (data: string, folder: string, id: string, to: number): Promise<Design> => writeByHand(data, folder, movedPage(await designAt(data, folder), id, to))

export async function deletePage(data: string, folder: string, id: string): Promise<Design> {
  const { design: next, page, at, boards } = withoutPage(await designAt(data, folder), id)
  await keepDeleted(data, folder, boards)
  await writeDeleted(data, folder, { ...(await deletedIn(data, folder)), [id]: { page, at, boards: boards.map(each => each.board.file) } })
  return writeByHand(data, folder, next)
}

/** Put a deleted page back, and its boards: each where it stood, as it was. */
export async function restorePage(data: string, folder: string, id: string): Promise<Design> {
  const was = paged(await designAt(data, folder))
  const { [id]: kept, ...rest } = await deletedIn(data, folder)
  if (!kept || was.pages.some(page => page.id === id)) throw new DesignError('Could not find the deleted page.')
  if (was.pages.length >= MAX_PAGES) throw new DesignError(`A design has ${MAX_PAGES} pages at most.`)
  const back = await takeDeleted(data, folder, kept.boards.filter(file => !was.boards.some(board => board.file === file)))
  await writeDeleted(data, folder, rest)
  const at = Math.min(Math.max(0, kept.at), was.pages.length)
  return writeByHand(data, folder, { ...was, pages: [...was.pages.slice(0, at), kept.page, ...was.pages.slice(at)], boards: withDeleted(was.boards, back) })
}
