// What a design is, and how its files are named: the rules the command, the server part and the
// dashboard share. Nothing here touches a disk or Node, so the dashboard imports it as it is.
//
// A design is a folder of the project's data on this computer, `designs/<yyyy-mm-dd>_<slug>/`
// beside its tickets, never in its repository: one HTML file per board, and `design.json`, which
// names the design, places each board on its canvas, and says who asked for it, the session that
// made it, and where it stands (open, a board picked, built). Everyone on this OpenAgent sees it.
// A design may have several pages, each a canvas of its own boards, as a design tool's file has.

/** The folder of the project's data the designs are in. */
export const DESIGNS_DIR = 'designs'

/** The file of a design's folder that says what the design is. */
export const DESIGN_FILE = 'design.json'

/** How big a board is drawn when its design does not say: a laptop's window. */
export const DEFAULT_BOARD = { w: 1280, h: 800 } as const

/** The room between two boards a design placed side by side for want of a place of their own. */
export const BOARD_GAP = 120

/** The most a board's file may weigh: a page an agent wrote, not a bundle. */
export const MAX_BOARD_BYTES = 2 * 1024 * 1024

/** The most pages a design has. */
export const MAX_PAGES = 40

/** Where a design stands: nobody picked yet, a board picked, or built in a pull request. */
export type DesignStatus = 'open' | 'picked' | 'built'

/**
 * One board of a design: its HTML file in the design's folder, its title, and its place and size
 * on the canvas. A page board (`page`) is a responsive page instead: it fills the width it is given
 * (the Designs page, the session tab, a phone) and is as tall as its page, `w` by `h` only its size
 * on the canvas and in a picture. In a design of several pages, `on` is the page it is on, by the
 * page's id; unsaid, the first one.
 */
export interface Board {
  file: string
  title: string
  x: number
  y: number
  w: number
  h: number
  page?: true
  on?: string
}

/** One page of a design: a canvas of its own boards, which name it by its id, under its title in the Pages menu. Not a page board, which is one board. */
export interface CanvasPage {
  id: string
  title: string
}

/**
 * One option of a design, as the person picks between them: a board, or, when the options are
 * sections of one page, the board and the state it shows that option in (`a-240-dark`), as
 * design.json names them.
 */
export interface DesignOption {
  /** What `picked` names it by: its board's file, or the id design.json gives it. */
  id: string
  title: string
  board: string
  state?: string
}

/** A design, as its `design.json` says it once read. */
export interface Design {
  title: string
  /** Who asked for it: a login (`suleimansh`) or a name. */
  asked?: string
  /** The session that made it, by its id. */
  session?: string
  /** When it was first written, ISO 8601. */
  made?: string
  status: DesignStatus
  /** The option picked, by its id (a board's file, unless design.json names its options): set once one is picked, and kept once built. */
  picked?: string
  /** The pull request that built it: its address. */
  pr?: string
  /** Its pages, in their order, when design.json names them: without, it has one, "Page 1". */
  pages?: CanvasPage[]
  boards: Board[]
  /** The options, when they are not the boards themselves: sections of one page, each shown in a state of it. */
  options?: DesignOption[]
}

/** A design folder's name: `<yyyy-mm-dd>_<slug>`, the slug kebab-case. */
export function isDesignFolder(name: string): boolean {
  return /^\d{4}-\d{2}-\d{2}_[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
}

/** A board's file name: an HTML file right in the design's folder. */
export function isBoardFile(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.html$/.test(name) && !name.includes('..')
}

/** A page's id: a short word, as "home". */
export function isPageId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id)
}

/** A design's file, by its folder and its name in it. */
export interface DesignFileName {
  folder: string
  file: string
}

/** The design file a path names: `<folder>/<file>`, the file a board's HTML or `design.json`. None for anything else. */
export function designFileAt(path: string): DesignFileName | undefined {
  const parts = path.split('/')
  if (parts.length !== 2) return undefined
  const [folder, file] = parts as [string, string]
  if (!isDesignFolder(folder) || (file !== DESIGN_FILE && !isBoardFile(file))) return undefined
  return { folder, file }
}

/** The design folder a word names: `<folder>`, with or without a trailing slash. */
export function designFolderAt(path: string): string | undefined {
  const folder = path.replace(/\/$/, '')
  return isDesignFolder(folder) ? folder : undefined
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

/** Why a `design.json` is no design, in words for whoever wrote it. */
export class DesignError extends Error {}

/**
 * A design from what its `design.json` holds, parsed: a title and its boards, each a file of its
 * folder; a board with no size is a laptop's window, and one with no place stands right of the
 * boards before it on its page. A board is on the page its `on` names; one that names none of the
 * design's pages is on the first. A status it does not say is open; a picked one names one of its
 * boards. Throws a {@link DesignError} saying what is wrong.
 */
export function designOf(value: unknown): Design {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new DesignError('design.json holds one JSON object')
  const raw = value as Record<string, unknown>
  const title = text(raw['title'])
  if (title === undefined) throw new DesignError('a design has a title')
  if (!Array.isArray(raw['boards'])) throw new DesignError('a design has boards: a list, each with its file and its title')
  const pages = raw['pages'] === undefined ? undefined : pagesOf(raw['pages'])
  const boards: Board[] = []
  // How far right the boards before reach, on each page.
  const rights = new Map<string | undefined, number>()
  for (const [at, entry] of raw['boards'].entries()) {
    if (typeof entry !== 'object' || entry === null) throw new DesignError(`board ${at + 1} is no object`)
    const board = entry as Record<string, unknown>
    const file = text(board['file'])
    if (file === undefined || !isBoardFile(file)) throw new DesignError(`board ${at + 1}'s file is an HTML file in the design's folder, as "a.html"`)
    if (boards.some(other => other.file === file)) throw new DesignError(`two boards are ${file}`)
    const w = finite(board['w']) && board['w'] > 0 ? board['w'] : DEFAULT_BOARD.w
    const h = finite(board['h']) && board['h'] > 0 ? board['h'] : DEFAULT_BOARD.h
    const on = pages?.find(page => page.id === board['on'])?.id
    const row = on ?? pages?.[0]?.id
    const placed = finite(board['x']) && finite(board['y'])
    const x = placed ? (board['x'] as number) : (rights.get(row) ?? 0)
    const y = placed ? (board['y'] as number) : 0
    boards.push({ file, title: text(board['title']) ?? file.replace(/\.html$/, ''), x, y, w, h, ...(board['page'] === true ? { page: true as const } : {}), ...(on !== undefined ? { on } : {}) })
    rights.set(row, Math.max(rights.get(row) ?? 0, x + w + BOARD_GAP))
  }
  const options = raw['options'] === undefined ? undefined : optionsOf(raw['options'], boards)
  const status = raw['status'] === 'picked' || raw['status'] === 'built' ? raw['status'] : 'open'
  const picked = text(raw['picked'])
  if (picked !== undefined && !choicesOf({ boards, ...(options ? { options } : {}) }).some(option => option.id === picked)) throw new DesignError(`the option picked, ${picked}, is none of the design's ${options ? 'options' : 'boards'}`)
  if (status === 'picked' && picked === undefined) throw new DesignError('a picked design names the option picked: "picked": "<board file, or option id>"')
  const optional = (key: 'asked' | 'session' | 'made' | 'pr') => (text(raw[key]) !== undefined ? { [key]: text(raw[key])! } : {})
  return {
    title,
    ...optional('asked'),
    ...optional('session'),
    ...optional('made'),
    status,
    ...(picked !== undefined ? { picked } : {}),
    ...optional('pr'),
    ...(pages ? { pages } : {}),
    boards,
    ...(options ? { options } : {}),
  }
}

/** The pages design.json names, checked: each an id no other has, and a title. */
function pagesOf(value: unknown): CanvasPage[] {
  if (!Array.isArray(value) || value.length === 0) throw new DesignError('pages is a list, each with its id and its title')
  if (value.length > MAX_PAGES) throw new DesignError(`a design has ${MAX_PAGES} pages at most`)
  const pages: CanvasPage[] = []
  for (const [at, entry] of value.entries()) {
    const raw = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    const id = raw['id']
    if (!isPageId(id)) throw new DesignError(`page ${at + 1}'s id is a short word, as "home"`)
    if (pages.some(other => other.id === id)) throw new DesignError(`two pages are ${id}`)
    pages.push({ id, title: text(raw['title']) ?? `Page ${at + 1}` })
  }
  return pages
}

/** The page a design that names none has. */
const ONE_PAGE: CanvasPage = { id: 'page-1', title: 'Page 1' }

/** A design's pages, in their order: the ones design.json names, else one, "Page 1". */
export function pagesIn(design: Pick<Design, 'pages'>): CanvasPage[] {
  return design.pages ?? [ONE_PAGE]
}

/** The page a board is on: the one its `on` names, else the first. */
export function pageOf(design: Pick<Design, 'pages'>, board: Pick<Board, 'on'>): CanvasPage {
  const pages = pagesIn(design)
  return pages.find(page => page.id === board.on) ?? pages[0]!
}

/** The boards on one page of a design, by the page's id. */
export function boardsOn<B extends Pick<Board, 'on'>>(design: { pages?: CanvasPage[]; boards: readonly B[] }, page: string): B[] {
  return design.boards.filter(board => pageOf(design, board).id === page)
}

/** A design as its first page alone: what a small picture of it draws. */
export function firstPage(design: Design): Design {
  return design.pages ? { ...design, boards: boardsOn(design, design.pages[0]!.id) } : design
}

/** The options design.json names, checked: each an id, a title, one of the boards, and the state it shows the option in. */
function optionsOf(value: unknown, boards: readonly Board[]): DesignOption[] {
  if (!Array.isArray(value) || value.length === 0) throw new DesignError('options is a list, each with its id, its title and its board')
  const options: DesignOption[] = []
  for (const [at, entry] of value.entries()) {
    const raw = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    const id = text(raw['id'])
    if (id === undefined || !/^[A-Za-z0-9][\w.-]*$/.test(id)) throw new DesignError(`option ${at + 1}'s id is a short word, as "a"`)
    if (options.some(other => other.id === id)) throw new DesignError(`two options are ${id}`)
    const board = text(raw['board']) ?? (boards.length === 1 ? boards[0]!.file : undefined)
    if (board === undefined || !boards.some(each => each.file === board)) throw new DesignError(`option ${id}'s board is one of the design's boards, by its file`)
    const state = text(raw['state'])
    options.push({ id, title: text(raw['title']) ?? id, board, ...(state !== undefined ? { state } : {}) })
  }
  return options
}

/** The options a person picks between: the ones design.json names, else every board. */
export function choicesOf(design: Pick<Design, 'boards' | 'options'>): DesignOption[] {
  return design.options ?? design.boards.map(board => ({ id: board.file, title: board.title, board: board.file }))
}

/** The option picked, when one is. */
export function pickedOption(design: Pick<Design, 'boards' | 'options' | 'picked'>): DesignOption | undefined {
  return design.picked === undefined ? undefined : choicesOf(design).find(option => option.id === design.picked)
}

/** A design from the text of its `design.json`; throws a {@link DesignError} saying what is wrong. */
export function parseDesign(json: string): Design {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (err) {
    throw new DesignError(`design.json is no JSON: ${err instanceof Error ? err.message : String(err)}`)
  }
  return designOf(value)
}

/** A design as its `design.json` is written: its keys in the order a person reads them. */
export function designJson(design: Design): string {
  return `${JSON.stringify(design, null, 2)}\n`
}

/** A board's or an option's short name: what its title says before " · " ("D" of "D · Card + rows"), when that is short; else its whole title. */
export function boardShort(board: Pick<Board, 'title'>): string {
  const head = board.title.split(' · ')[0]!.trim()
  return head !== board.title && head.length <= 3 ? head : board.title
}

/** A pull request's number, from its address. */
export function prNumber(url: string): number | undefined {
  const match = /\/pull\/(\d+)(?:[/?#]|$)/.exec(url)
  return match ? Number(match[1]) : undefined
}

/** Where a design stands, in the few words its badge says: "Open", "Picked D", "Built · #2727". */
export function statusWords(design: Pick<Design, 'status' | 'picked' | 'pr' | 'boards' | 'options'>): string {
  if (design.status === 'built') {
    const number = design.pr === undefined ? undefined : prNumber(design.pr)
    return number === undefined ? 'Built' : `Built · #${number}`
  }
  if (design.status === 'picked') {
    const option = pickedOption(design)
    return option ? `Picked ${boardShort(option)}` : 'Picked'
  }
  return 'Open'
}

/** The box every board of a design stands in, on its canvas. An empty design's is a laptop's window at the origin. */
export function boundsOf(boards: readonly Pick<Board, 'x' | 'y' | 'w' | 'h'>[]): { x: number; y: number; w: number; h: number } {
  if (boards.length === 0) return { x: 0, y: 0, ...DEFAULT_BOARD }
  const left = Math.min(...boards.map(board => board.x))
  const top = Math.min(...boards.map(board => board.y))
  const right = Math.max(...boards.map(board => board.x + board.w))
  const bottom = Math.max(...boards.map(board => board.y + board.h))
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** A design's folder as read: what its `design.json` says, or why it says nothing, and the boards written so far, each with a mark that changes when it does. */
export interface DesignRead {
  folder: string
  design?: Design
  /** Why `design.json` says nothing: there is none yet, or it is wrong. */
  error?: string
  /** The boards' files there, each with a mark that changes when the file does. */
  written: Record<string, string>
  /** How many comments it has, and how many of its asks wait on the agent. */
  comments?: { all: number; owed: number }
}

/** When a design was made, as its design.json says; one with none yet, its folder's date: what the newest first are sorted by. */
export const madeOf = (read: DesignRead): string => read.design?.made ?? read.folder.slice(0, 10)
