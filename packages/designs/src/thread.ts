import { MAX_STATE, type PickedElement } from './bridge.js'

// The comments on a design, as everything reads them: the dashboard too, so nothing here touches
// a disk or Node. Each one is made on a board, at a point of it, on an element of it or on the
// whole board, in the state the board was in, with what the person drew. An ask is for the agent:
// it goes to the session that made the design, and is owed an answer until the agent's reply is
// the last word of its thread. A note is for people, and wakes nobody.
//
// Each word a person sends the agent (the ask itself, a reply in its thread, a call for a different
// try) keeps the boards as they were before it, beside the comments (`kept`), and the agent's answer
// as they were then: that answer can be undone, which takes its change, and only it, out of them.

/** The most marks one comment holds, and points one stroke of the pen. */
const MAX_MARKS = 60
const MAX_POINTS = 2_000

/** The colours a mark is drawn in, by their names. */
export const MARK_COLOURS = {
  Red: '#e5484d',
  Orange: '#f76b15',
  Yellow: '#f5b70a',
  Green: '#30a46c',
  Teal: '#12a594',
  Blue: '#3b82f6',
  Purple: '#8e4ec6',
  Pink: '#d6409f',
  Grey: '#a1a1aa',
  Stone: '#78716c',
} as const

/** The colour a mark is drawn in unless another is picked: red, clear on the canvas, dark or light, and on a white board. A grey is lost on one of them. */
export const MARK_COLOUR = MARK_COLOURS.Red

/** A mark's colour, by its value. */
export type MarkColour = (typeof MARK_COLOURS)[keyof typeof MARK_COLOURS]
const COLOURS: readonly string[] = Object.values(MARK_COLOURS)

/**
 * One thing a person drew on a board, in the board's own pixels (or the canvas's): a stroke of the
 * pen, or a shape from one point to another; each in its colour, as wide as it looks on the screen
 * whatever the zoom (unsaid, as wide as the canvas draws marks it is not told the width of), solid
 * unless it says dashed or dotted. A line or an arrow bent passes through its `bend`.
 */
export type Mark =
  | { kind: 'pen'; colour: string; width?: number; style?: DashStyle; points: [number, number][] }
  | { kind: ShapeKind; colour: string; width?: number; style?: DashStyle; from: [number, number]; to: [number, number]; bend?: [number, number] }

/** How a mark's stroke is broken, if it is: solid says nothing. */
export const DASH_STYLES = ['dashed', 'dotted'] as const
export type DashStyle = (typeof DASH_STYLES)[number]

/** Whether a shape is drawn from one end to the other, so it can be bent. */
export const bends = (kind: Mark['kind']): kind is 'line' | 'arrow' => kind === 'line' || kind === 'arrow'

/** The shapes a person draws from one point to another. */
export const SHAPE_KINDS = ['box', 'circle', 'line', 'arrow'] as const
export type ShapeKind = (typeof SHAPE_KINDS)[number]

/** The widest a mark is drawn, in pixels. */
const MAX_WIDTH = 40

/** Who wrote: a login on a computer shared by a team, else the person's git name and email. */
export interface Writer {
  name: string
  email?: string
  /** On a computer shared by a team: their GitHub login, and their picture there as of their sign-in. */
  login?: string
  avatar?: string
  /** The agent's reply: the session that wrote it. */
  session?: string
}

/** One message of a thread after its first: a person's, or the agent's. */
export interface Reply {
  by: Writer
  at: string
  text: string
  /** The agent wrote it, through `designs answer`. */
  agent?: true
  /** The boards the agent changed since it was asked, by their files. */
  changed?: string[]
  /** A person's word in an ask's thread: where the boards are kept as they were before it (`Comment.kept`). */
  kept?: string
  /** A person's call for a different try at the ask: the words are ours, not theirs. */
  rethink?: true
  /** The agent's answer, undone: who removed its change from the boards, and when. Every other change stays. */
  undone?: { by: Writer; at: string }
}

/** A comment: the first message of its thread, where it was made, and the replies. */
export interface Comment {
  id: string
  kind: 'ask' | 'note'
  /** The board it is on, by its file; none for a note put on the canvas beside the boards. */
  board?: string
  /** The page a note beside the boards is on, by the page's id, in a design of several; unsaid, the first. */
  on?: string
  /** The board's state when it was made (`a-240-dark`). */
  state?: string
  /** The width a page board had when it was made: what its marks are drawn at. */
  width?: number
  /** Where its pin is: on its board, in the board's pixels; on the canvas, in design.json's. */
  at: [number, number]
  element?: PickedElement
  /** An ask of the whole design, typed in the bar at the canvas's foot with nothing pointed at: about every board. It has no pin; its board is the one the agent's picture is of. */
  whole?: true
  marks: Mark[]
  by: Writer
  made: string
  text: string
  /** The picture the agent was sent, of the board with what was drawn: its file beside the comments. */
  picture?: string
  /** The sessions it was sent to, the last one last. */
  sessions?: string[]
  /** An ask: where the boards are kept as they were before it and when it was answered, a folder beside the comments (`comments/<id>/0`). What Undo takes back. */
  kept?: string
  /** When who wrote it last changed its words. */
  edited?: string
  /** Settled: who said so, and when. It waits on nobody, and its pin leaves the canvas. */
  resolved?: { by: Writer; at: string }
  replies: Reply[]
}

/**
 * A comment as a page reads it, with what the person reading may do with it: `mine`, they wrote
 * it, so they may change its words; `removable`, they may delete it (their own, and the team's
 * owner anyone's). Anyone resolves a thread, and opens it again.
 */
export interface SeenComment extends Comment {
  mine?: true
  removable?: true
}

/** Whether an ask still waits on the agent: its last word is a person's, and nobody resolved it. */
export function owed(comment: Pick<Comment, 'kind' | 'replies' | 'resolved'>): boolean {
  if (comment.kind !== 'ask' || comment.resolved) return false
  const last = comment.replies.at(-1)
  return last === undefined || last.agent !== true
}

/** One ask of a thread: a person's word to the agent, and the agent's answer to it, once it came. */
export interface Asked {
  /** Which message of the thread the word is: -1 the comment itself, else a reply, by its place. */
  word: number
  text: string
  by: Writer
  at: string
  /** Where the boards are kept as they were before it. */
  kept?: string
  /** A call for a different try, not words of the person's. */
  rethink?: true
  /** The agent's answer: the reply, and its place among the replies. */
  answer?: { reply: Reply; at: number }
}

/** The asks of a thread, the oldest first: the comment, then each word a person sent after it; each with the agent's last answer before the next. None for a note. */
export function asksOf(comment: Pick<Comment, 'kind' | 'text' | 'by' | 'made' | 'kept' | 'replies'>): Asked[] {
  if (comment.kind !== 'ask') return []
  const asks: Asked[] = [{ word: -1, text: comment.text, by: comment.by, at: comment.made, ...(comment.kept !== undefined ? { kept: comment.kept } : {}) }]
  comment.replies.forEach((reply, at) => {
    if (reply.agent) asks.at(-1)!.answer = { reply, at }
    else asks.push({ word: at, text: reply.text, by: reply.by, at: reply.at, ...(reply.kept !== undefined ? { kept: reply.kept } : {}), ...(reply.rethink ? { rethink: true as const } : {}) })
  })
  return asks
}

/** Where the boards are kept before a word of a thread: `comments/<id>/<n>`, `n` how many words the thread had. */
export const keptAt = (id: string, words: number): string => `comments/${id}/${words}`

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const point = (value: unknown): [number, number] | undefined => (Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1]) ? [value[0], value[1]] : undefined)

/** The marks a page sent, checked: each a known kind, its colour one of ours, its points numbers; the rest left out. */
export function marksOf(value: unknown): Mark[] {
  if (!Array.isArray(value)) return []
  const marks: Mark[] = []
  for (const entry of value.slice(0, MAX_MARKS)) {
    if (typeof entry !== 'object' || entry === null) continue
    const raw = entry as Record<string, unknown>
    const colour = COLOURS.find(each => each === raw['colour']) ?? MARK_COLOUR
    const width = finite(raw['width']) && raw['width'] > 0 ? { width: Math.min(MAX_WIDTH, Math.round(raw['width'] * 10) / 10) } : {}
    const dash = DASH_STYLES.find(each => each === raw['style'])
    const style = dash ? { style: dash } : {}
    const shape = SHAPE_KINDS.find(each => each === raw['kind'])
    if (raw['kind'] === 'pen' && Array.isArray(raw['points'])) {
      const points = raw['points'].slice(0, MAX_POINTS).map(point).filter((each): each is [number, number] => each !== undefined)
      if (points.length > 0) marks.push({ kind: 'pen', colour, ...width, ...style, points })
    } else if (shape) {
      const from = point(raw['from'])
      const to = point(raw['to'])
      const bend = bends(shape) ? point(raw['bend']) : undefined
      if (from && to) marks.push({ kind: shape, colour, ...width, ...style, from, to, ...(bend ? { bend } : {}) })
    }
  }
  return marks
}

/** A board's state as a comment keeps it, or none. */
export function stateOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value.slice(0, MAX_STATE) : undefined
}

/**
 * The marks as SVG shapes, in the board's pixels: what the picture the agent is sent draws over the
 * board, and the canvas over a board drawn at `scale`, each as wide on the screen as it was drawn
 * whatever the zoom; an arrow's head small, as wide too.
 */
export function marksSvg(marks: readonly Mark[], unsaid = 2, scale = 1): string {
  const head = (from: [number, number], to: [number, number], width: number) => {
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0])
    const size = 3 * width + 4 / scale
    const a = (turn: number) => `${to[0] - size * Math.cos(angle + turn)},${to[1] - size * Math.sin(angle + turn)}`
    return `M${a(0.45)} L${to[0]},${to[1]} L${a(-0.45)}`
  }
  return marks
    .map(mark => {
      const width = (mark.width ?? unsaid) / scale
      const dashes = mark.style === 'dashed' ? ` stroke-dasharray="${width * 3} ${width * 2.5}"` : mark.style === 'dotted' ? ` stroke-dasharray="0 ${width * 2}"` : ''
      const stroke = `fill="none" stroke="${mark.colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`
      if (mark.kind === 'pen') return `<path ${stroke}${dashes} d="M${mark.points.map(p => `${p[0]},${p[1]}`).join(' L')}"/>`
      const [x1, y1] = mark.from
      const [x2, y2] = mark.to
      if (bends(mark.kind)) {
        // Bent, a curve through its bend: the curve's control point is where the bend is pulled to.
        const control = mark.bend ? controlOf(mark.from, mark.to, mark.bend) : undefined
        const line = control ? `<path ${stroke}${dashes} d="M${x1},${y1} Q${control[0]},${control[1]} ${x2},${y2}"/>` : `<path ${stroke}${dashes} d="M${x1},${y1} L${x2},${y2}"/>`
        // The head solid, however its line is broken.
        return mark.kind === 'arrow' ? `${line}<path ${stroke} d="${head(control ?? mark.from, mark.to, width)}"/>` : line
      }
      const [x, y, w, h] = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)]
      if (mark.kind === 'box') return `<rect ${stroke}${dashes} x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/>`
      return `<ellipse ${stroke}${dashes} cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}"/>`
    })
    .join('')
}

/** The control point of the curve from `from` to `to` that passes through `bend` halfway. */
export function controlOf(from: [number, number], to: [number, number], bend: [number, number]): [number, number] {
  return [2 * bend[0] - (from[0] + to[0]) / 2, 2 * bend[1] - (from[1] + to[1]) / 2]
}
