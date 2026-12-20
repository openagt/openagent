import type { Picture } from './capture.js'

// What a person draws on a picture before it is attached (#2768, the mock's board 3): a box, an
// arrow, a line by hand, a note, and a black box over what must not be shown. Each is kept in the
// picture's CSS pixels, and painted over the picture's own pixels at its ratio: on the editor's
// canvas as it is drawn, and into the PNG that is attached, by the same code, so what is attached
// is what was seen.

export type Point = [x: number, y: number]

export type Mark =
  | { kind: 'box'; colour: string; from: Point; to: Point }
  | { kind: 'arrow'; colour: string; from: Point; to: Point }
  | { kind: 'pen'; colour: string; points: Point[] }
  | { kind: 'note'; colour: string; at: Point; text: string }
  /** A filled black box: what is under it is not in the picture. */
  | { kind: 'hide'; from: Point; to: Point }

/** A mark's kind: a tool of the editor. */
export type Tool = Mark['kind']

/**
 * The colours a mark is drawn in, by their names: the designs plugin's red, orange and blue
 * (`MARK_COLOURS`, `packages/designs/src/thread.ts`), and black.
 */
export const COLOURS = { Red: '#e5484d', Orange: '#f76b15', Blue: '#3b82f6', Black: '#18181b' } as const

/** How wide a box, an arrow and the pen draw, in CSS pixels. */
const STROKE = 2.5
/** A box's corner. */
const CORNER = 6
/** An arrow's head: how long its two strokes are, and how far each opens from the shaft. */
const HEAD = { length: 12, angle: Math.PI / 7 }
/** A note: its type, its line's height, its padding and corner, and how wide its text runs before it wraps. */
export const NOTE = { size: 13, line: 18, padX: 10, padY: 6, corner: 8, width: 230 } as const

/** Whether a mark has an extent: a press that did not move draws nothing. */
export function drawsSomething(mark: Mark): boolean {
  if (mark.kind === 'note') return mark.text.trim() !== ''
  if (mark.kind === 'pen') return mark.points.length > 1
  const [width, height] = [Math.abs(mark.to[0] - mark.from[0]), Math.abs(mark.to[1] - mark.from[1])]
  return mark.kind === 'arrow' ? Math.hypot(width, height) >= 4 : width >= 2 && height >= 2
}

/** `text` in lines no wider than `width`, broken at its spaces and its own line ends; a word wider than a line stands alone on one. */
export function wrapped(text: string, width: number, measure: (words: string) => number): string[] {
  return text.split('\n').flatMap(line => {
    const lines: string[] = []
    let current = ''
    for (const word of line.split(/\s+/).filter(Boolean)) {
      const longer = current === '' ? word : `${current} ${word}`
      if (current !== '' && measure(longer) > width) {
        lines.push(current)
        current = word
      } else current = longer
    }
    return [...lines, current]
  })
}

/** The font a note is written in: the page's own. */
export function noteFont(): string {
  return `500 ${NOTE.size}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, corner: number): void {
  ctx.beginPath()
  // Every browser the dashboard runs in rounds a rectangle; a canvas that cannot draws it square.
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, width, height, Math.min(corner, width / 2, height / 2))
  else ctx.rect(x, y, width, height)
}

function paintMark(ctx: CanvasRenderingContext2D, mark: Mark, font: string): void {
  ctx.lineWidth = STROKE
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (mark.kind === 'hide') {
    ctx.fillStyle = '#000'
    ctx.fillRect(Math.min(mark.from[0], mark.to[0]), Math.min(mark.from[1], mark.to[1]), Math.abs(mark.to[0] - mark.from[0]), Math.abs(mark.to[1] - mark.from[1]))
    return
  }
  ctx.strokeStyle = mark.colour
  ctx.fillStyle = mark.colour
  if (mark.kind === 'box') {
    rounded(ctx, Math.min(mark.from[0], mark.to[0]), Math.min(mark.from[1], mark.to[1]), Math.abs(mark.to[0] - mark.from[0]), Math.abs(mark.to[1] - mark.from[1]), CORNER)
    ctx.stroke()
  } else if (mark.kind === 'arrow') {
    const [[x1, y1], [x2, y2]] = [mark.from, mark.to]
    const along = Math.atan2(y2 - y1, x2 - x1)
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    for (const side of [-1, 1]) {
      ctx.moveTo(x2, y2)
      ctx.lineTo(x2 - HEAD.length * Math.cos(along + side * HEAD.angle), y2 - HEAD.length * Math.sin(along + side * HEAD.angle))
    }
    ctx.stroke()
  } else if (mark.kind === 'pen') {
    ctx.beginPath()
    mark.points.forEach(([x, y], index) => (index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
    ctx.stroke()
  } else {
    ctx.font = font
    ctx.textBaseline = 'middle'
    const lines = wrapped(mark.text, NOTE.width, words => ctx.measureText(words).width)
    const width = Math.max(...lines.map(line => ctx.measureText(line).width)) + 2 * NOTE.padX
    rounded(ctx, mark.at[0], mark.at[1], width, lines.length * NOTE.line + 2 * NOTE.padY, NOTE.corner)
    ctx.fill()
    ctx.fillStyle = '#fff'
    lines.forEach((line, index) => ctx.fillText(line, mark.at[0] + NOTE.padX, mark.at[1] + NOTE.padY + (index + 0.5) * NOTE.line))
  }
}

/** Paint `picture`'s pixels, then `marks` over them, on a canvas of the picture's size. */
export function paint(canvas: HTMLCanvasElement, picture: Picture, marks: readonly Mark[], font: string = noteFont()): void {
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(picture.canvas, 0, 0)
  // The marks are in CSS pixels: `ratio` of the picture's pixels each.
  ctx.setTransform(picture.ratio, 0, 0, picture.ratio, 0, 0)
  for (const mark of marks) paintMark(ctx, mark, font)
}

/** A canvas of `picture`'s size. */
export function canvasFor(picture: Picture): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = picture.canvas.width
  canvas.height = picture.canvas.height
  return canvas
}

/** `picture` with `marks` drawn into its pixels: what is attached. */
export function flattened(picture: Picture, marks: readonly Mark[], font?: string): HTMLCanvasElement {
  const canvas = canvasFor(picture)
  paint(canvas, picture, marks, font)
  return canvas
}
