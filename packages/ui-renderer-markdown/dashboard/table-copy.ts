// A reply's table as its copy menu takes it (`TableCopy`): read off the table the page shows, so
// each copy holds the words a person sees (no backticks, no stars), as CSV, as HTML, or as a PNG
// of the table as it is drawn.

/** The table's rows, header first, each a list of its cells' words, a new line where a cell breaks its own (`<br>`). */
export function tableRows(table: HTMLTableElement): string[][] {
  const words = (cell: HTMLElement) => {
    const copy = cell.cloneNode(true) as HTMLElement
    for (const br of copy.querySelectorAll('br')) br.replaceWith('\n')
    return copy.textContent.trim()
  }
  return Array.from(table.rows, row => Array.from(row.cells, words))
}

/** As a spreadsheet reads it: a cell with a comma, a quote or a line break in quotes, its quotes doubled. */
export function asCsv(rows: string[][]): string {
  const cell = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)
  return rows.map(cells => cells.map(cell).join(',')).join('\n')
}

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** A plain HTML table: its first row the header, no styles of the page's. */
export function asHtml(rows: string[][]): string {
  const [header = [], ...body] = rows
  const row = (cells: string[], tag: 'th' | 'td') => `<tr>${cells.map(text => `<${tag}>${escaped(text).replaceAll('\n', '<br>')}</${tag}>`).join('')}</tr>`
  return `<table><thead>${row(header, 'th')}</thead><tbody>${body.map(cells => row(cells, 'td')).join('')}</tbody></table>`
}

/** Whether a computed colour shows anything: `transparent`, `rgba(0, 0, 0, 0)` and `oklab(… / 0)` do not. */
function shows(color: string): boolean {
  return color !== '' && color !== 'transparent' && !/(?:,\s*0|\/\s*0)\)$/.test(color)
}

/** The colour the table stands on: its own, else the first of the boxes it is in that has one. */
function groundOf(table: HTMLElement): string {
  for (let at: HTMLElement | null = table; at; at = at.parentElement) {
    const color = getComputedStyle(at).backgroundColor
    if (shows(color)) return color
  }
  return '#fff'
}

/** Room around the table in the picture, in CSS pixels. */
const MARGIN = 12

/**
 * The table as the page draws it, as a PNG at twice its size at least (sharp on a dense screen):
 * the fills and the rules of its parts and its words where they stand, in their fonts and colours,
 * on the colour it stands on.
 */
export function tableImage(table: HTMLTableElement): Promise<Blob> {
  const box = table.getBoundingClientRect()
  const scale = Math.max(2, window.devicePixelRatio || 1)
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil((box.width + 2 * MARGIN) * scale)
  canvas.height = Math.ceil((box.height + 2 * MARGIN) * scale)
  const context = canvas.getContext('2d')
  if (!context) return Promise.reject(new Error('This browser draws no canvas'))
  context.scale(scale, scale)
  context.fillStyle = groundOf(table)
  context.fillRect(0, 0, box.width + 2 * MARGIN, box.height + 2 * MARGIN)
  context.translate(MARGIN - box.left, MARGIN - box.top)

  for (const part of [table, ...Array.from(table.querySelectorAll<HTMLElement>('*'))]) {
    const style = getComputedStyle(part)
    if (shows(style.backgroundColor)) {
      context.fillStyle = style.backgroundColor
      for (const rect of Array.from(part.getClientRects())) context.fillRect(rect.left, rect.top, rect.width, rect.height)
    }
    const rect = part.getBoundingClientRect()
    const sides = [
      ['Top', rect.left, rect.top, rect.width, null],
      ['Bottom', rect.left, null, rect.width, null],
      ['Left', rect.left, rect.top, null, rect.height],
      ['Right', null, rect.top, null, rect.height],
    ] as const
    for (const [side, x, y, w, h] of sides) {
      const width = parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) || 0
      const color = style.getPropertyValue(`border-${side.toLowerCase()}-color`)
      if (width === 0 || style.getPropertyValue(`border-${side.toLowerCase()}-style`) === 'none' || !shows(color)) continue
      context.fillStyle = color
      context.fillRect(x ?? rect.right - width, y ?? rect.bottom - width, w ?? width, h ?? width)
    }
  }

  // Each word where the page set it, so the lines break as they do on the page.
  const words = document.createTreeWalker(table, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = words.nextNode() as Text | null; node; node = words.nextNode() as Text | null) {
    const style = getComputedStyle(node.parentElement!)
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    context.fillStyle = style.color
    for (const word of node.data.matchAll(/\S+/g)) {
      range.setStart(node, word.index)
      range.setEnd(node, word.index + word[0].length)
      const rects = range.getClientRects()
      // A word broken over two lines (a long path in a narrow cell) is drawn a letter at a time.
      const pieces = rects.length > 1 ? Array.from(word[0], (letter, i) => ({ text: letter, at: word.index + i })) : [{ text: word[0], at: word.index }]
      for (const piece of pieces) {
        if (pieces.length > 1) {
          range.setStart(node, piece.at)
          range.setEnd(node, piece.at + piece.text.length)
        }
        const rect = range.getBoundingClientRect()
        context.fillText(piece.text, rect.left, rect.bottom - context.measureText(piece.text).fontBoundingBoxDescent)
      }
    }
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The table could not be drawn'))), 'image/png'))
}
