// What a design is, and how its files are named: the rules the command, the server part and the
// dashboard share. Nothing here touches a disk or Node, so the dashboard imports it as it is.
//
// A design is a folder of the project's repository, `designs/<yyyy-mm-dd>_<slug>/`: one HTML file
// per board, and `design.json`, which names the design, places each board on its canvas, and says
// who asked for it, the session that made it, and where it stands (open, a board picked, built).

/** The repository's folder the designs are in. */
export const DESIGNS_DIR = 'designs'

/** The file of a design's folder that says what the design is. */
export const DESIGN_FILE = 'design.json'

/** How big a board is drawn when its design does not say: a laptop's window. */
export const DEFAULT_BOARD = { w: 1280, h: 800 } as const

/** The room between two boards a design placed side by side for want of a place of their own. */
export const BOARD_GAP = 120

/** The most a board's file may weigh: a page an agent wrote, not a bundle. */
export const MAX_BOARD_BYTES = 2 * 1024 * 1024

/** Where a design stands: nobody picked yet, a board picked, or built in a pull request. */
export type DesignStatus = 'open' | 'picked' | 'built'

/** One board of a design: its HTML file in the design's folder, its title, and its place and size on the canvas. */
export interface Board {
  file: string
  title: string
  x: number
  y: number
  w: number
  h: number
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
  /** The board picked, by its file: set once a board is picked, and kept once built. */
  picked?: string
  /** The pull request that built it: its address. */
  pr?: string
  boards: Board[]
}

/** A design folder's name: `<yyyy-mm-dd>_<slug>`, the slug kebab-case. */
export function isDesignFolder(name: string): boolean {
  return /^\d{4}-\d{2}-\d{2}_[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
}

/** A board's file name: an HTML file right in the design's folder. */
export function isBoardFile(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.html$/.test(name) && !name.includes('..')
}

/** A design's file, by its folder and its name in it. */
export interface DesignFileName {
  folder: string
  file: string
}

/**
 * The design file a path names: `designs/<folder>/<file>`, or `<folder>/<file>`, a leading `./`
 * allowed; the file a board's HTML or `design.json`. None for anything else.
 */
export function designFileAt(path: string): DesignFileName | undefined {
  const parts = path.replace(/^\.\//, '').split('/')
  if (parts[0] === DESIGNS_DIR) parts.shift()
  if (parts.length !== 2) return undefined
  const [folder, file] = parts as [string, string]
  if (!isDesignFolder(folder) || (file !== DESIGN_FILE && !isBoardFile(file))) return undefined
  return { folder, file }
}

/** The design folder a path names: `designs/<folder>`, `<folder>`, with or without a trailing slash. */
export function designFolderAt(path: string): string | undefined {
  const parts = path.replace(/^\.\//, '').replace(/\/$/, '').split('/')
  if (parts[0] === DESIGNS_DIR) parts.shift()
  return parts.length === 1 && isDesignFolder(parts[0]!) ? parts[0] : undefined
}

/**
 * The design files a command line writes with `designs put`, in the order it writes them: what the
 * chat finds in the agent's commands to draw a design's card under them.
 */
export function putsIn(command: string): DesignFileName[] {
  const found: DesignFileName[] = []
  for (const match of command.matchAll(/(?:^|[\n;&|(`])\s*designs\s+put\s+['"]?([^\s'"<>|;&]+)/g)) {
    const named = designFileAt(match[1]!)
    if (named) found.push(named)
  }
  return found
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

/** Why a `design.json` is no design, in words for whoever wrote it. */
export class DesignError extends Error {}

/**
 * A design from what its `design.json` holds, parsed: a title and its boards, each a file of its
 * folder; a board with no size is a laptop's window, and one with no place stands right of the
 * boards before it. A status it does not say is open; a picked one names one of its boards.
 * Throws a {@link DesignError} saying what is wrong.
 */
export function designOf(value: unknown): Design {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new DesignError('design.json holds one JSON object')
  const raw = value as Record<string, unknown>
  const title = text(raw['title'])
  if (title === undefined) throw new DesignError('a design has a title')
  if (!Array.isArray(raw['boards'])) throw new DesignError('a design has boards: a list, each with its file and its title')
  const boards: Board[] = []
  let right = 0
  for (const [at, entry] of raw['boards'].entries()) {
    if (typeof entry !== 'object' || entry === null) throw new DesignError(`board ${at + 1} is no object`)
    const board = entry as Record<string, unknown>
    const file = text(board['file'])
    if (file === undefined || !isBoardFile(file)) throw new DesignError(`board ${at + 1}'s file is an HTML file in the design's folder, as "a.html"`)
    if (boards.some(other => other.file === file)) throw new DesignError(`two boards are ${file}`)
    const w = finite(board['w']) && board['w'] > 0 ? board['w'] : DEFAULT_BOARD.w
    const h = finite(board['h']) && board['h'] > 0 ? board['h'] : DEFAULT_BOARD.h
    const placed = finite(board['x']) && finite(board['y'])
    const x = placed ? (board['x'] as number) : right
    const y = placed ? (board['y'] as number) : 0
    boards.push({ file, title: text(board['title']) ?? file.replace(/\.html$/, ''), x, y, w, h })
    right = Math.max(right, x + w + BOARD_GAP)
  }
  const status = raw['status'] === 'picked' || raw['status'] === 'built' ? raw['status'] : 'open'
  const picked = text(raw['picked'])
  if (picked !== undefined && !boards.some(board => board.file === picked)) throw new DesignError(`the board picked, ${picked}, is none of the design's boards`)
  if (status === 'picked' && picked === undefined) throw new DesignError('a picked design names the board picked: "picked": "<file>"')
  const optional = (key: 'asked' | 'session' | 'made' | 'pr') => (text(raw[key]) !== undefined ? { [key]: text(raw[key])! } : {})
  return {
    title,
    ...optional('asked'),
    ...optional('session'),
    ...optional('made'),
    status,
    ...(picked !== undefined ? { picked } : {}),
    ...optional('pr'),
    boards,
  }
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

/** A board's short name: what its title says before " · " ("D" of "D · Card + rows"), when that is short; else its whole title. */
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
export function statusWords(design: Pick<Design, 'status' | 'picked' | 'pr' | 'boards'>): string {
  if (design.status === 'built') {
    const number = design.pr === undefined ? undefined : prNumber(design.pr)
    return number === undefined ? 'Built' : `Built · #${number}`
  }
  if (design.status === 'picked') {
    const board = design.boards.find(each => each.file === design.picked)
    return board ? `Picked ${boardShort(board)}` : 'Picked'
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

/** A design's folder as read from one place: what its `design.json` says, or why it says nothing, and the boards written so far, each with a mark that changes when it does. */
export interface DesignRead {
  folder: string
  design?: Design
  /** Why `design.json` says nothing: there is none yet, or it is wrong. */
  error?: string
  /** The boards' files there, each with a mark that changes when the file does. */
  written: Record<string, string>
}

/** Where a design was read from: the project's folder, or a session's checkout or branch. */
export type DesignFrom = 'project' | 'checkout' | 'branch'

/** A design as the dashboard lists it: read, and where from. */
export interface ListedDesign extends DesignRead {
  from: DesignFrom
  /** The session whose checkout or branch it was read from; none for the project's folder. */
  session?: string
}
