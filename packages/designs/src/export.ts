import { crc32, deflateRawSync } from 'node:zlib'
import { standalone, withBridge } from './bridge.js'
import { boardsOn, DESIGN_FILE, pagesIn, type Board, type Design } from './design.js'
import { printPdf, shootBoard } from './picture.js'
import { readDesignFile } from './read.js'
import { stateOf } from './thread.js'

// A design, to keep or to hand to somebody without OpenAgent, from the design's Share menu:
//
// - a PNG: one picture of every board of one page of the design, each under its title, laid out as
//   on the canvas: a page is a canvas of its own;
// - a PDF: one page per board, the design's pages one after another, each page as big as its
//   board, with the board's picture;
// - HTML: a zip of the design's files: every board's page, design.json, and an index.html that
//   shows the boards side by side, the design's pages one under another, each under its title.
//
// Each board is shown in the view the page shows it in (`states`), at the size design.json gives
// it. The comments and what people drew on the boards are not in it: they are of the canvas.

export const EXPORTS = ['png', 'pdf', 'html'] as const
export type ExportAs = (typeof EXPORTS)[number]

/** A design as a file: its name, what it is, and its bytes. */
export interface Exported {
  name: string
  type: string
  bytes: Buffer
}

/** One board to draw: where it stands, and what its frame shows, a page given whole (`doc`) or a file beside the sheet (`src`). */
type Framed = Pick<Board, 'title' | 'x' | 'y' | 'w' | 'h'> & ({ doc: string } | { src: string })

/** A title over the boards below it, at its left top corner: a design's page, among others on one sheet. */
type Heading = Pick<Board, 'title' | 'x' | 'y'>

/** The boards on one page: the page, how big its picture is, by how much it is drawn smaller than the boards are, and where each board is on it, before that. */
export interface Sheet {
  html: string
  w: number
  h: number
  zoom: number
  at: Pick<Board, 'x' | 'y' | 'w' | 'h'>[]
}

/** The room around the boards, and over each for its title. */
const MARGIN = 80
const TITLE = 48
/** The room a page's title takes over its boards, and between one page's boards and the next page's title, where a sheet has several. */
const HEADING = 96
const BETWEEN = 160
/** The longest side a picture may have, in pixels: past it, the whole is drawn smaller. */
const LONGEST = 12_000

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/**
 * The boards on one page, placed as on the canvas, each under its title, in a frame as the canvas
 * has it (scripts run, and nothing else), with `headings` over them. How big the page is, and by
 * how much it is drawn smaller so no side is past `longest`.
 */
export function sheet(title: string, boards: readonly Framed[], longest = LONGEST, headings: readonly Heading[] = []): Sheet {
  const left = Math.min(...boards.map(board => board.x)) - MARGIN
  const top = Math.min(...boards.map(board => board.y - TITLE), ...headings.map(heading => heading.y)) - MARGIN
  const w = Math.max(...boards.map(board => board.x + board.w)) + MARGIN - left
  const h = Math.max(...boards.map(board => board.y + board.h)) + MARGIN - top
  const zoom = Math.min(1, longest / w, longest / h)
  const frames = boards.map(board => {
    const at = `left:${board.x - left}px;top:${board.y - top}px`
    // A page given whole is set once the sheet is laid out: its scripts find their frame at its size.
    const shows = 'doc' in board ? `data-doc="${escaped(board.doc)}"` : `src="${escaped(board.src)}"`
    const name = 'src' in board ? `<a href="${escaped(board.src)}">${escaped(board.title)}</a>` : escaped(board.title)
    return `<h2 style="left:${board.x - left}px;top:${board.y - top - TITLE}px;width:${board.w}px">${name}</h2>\n<iframe title="${escaped(board.title)}" sandbox="allow-scripts" style="${at};width:${board.w}px;height:${board.h}px" ${shows}></iframe>`
  })
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escaped(title)}</title>
<style>
html, body { margin: 0; background: #f4f4f5; }
body { position: relative; width: ${w}px; height: ${h}px; zoom: ${zoom}; }
h2 { position: absolute; margin: 0; overflow: hidden; font: 500 28px/${TITLE}px system-ui, sans-serif; color: #52525b; white-space: nowrap; text-overflow: ellipsis; }
h2 a { color: inherit; text-decoration: none; }
h1 { position: absolute; margin: 0; font: 600 48px/${HEADING}px system-ui, sans-serif; color: #18181b; white-space: nowrap; }
iframe { position: absolute; border: 0; background: #fff; box-shadow: 0 0 0 1px #d4d4d8; }
</style>
</head>
<body>
${[...headings.map(heading => `<h1 style="left:${heading.x - left}px;top:${heading.y - top}px">${escaped(heading.title)}</h1>`), ...frames].join('\n')}
<script>document.body.offsetHeight; for (const frame of document.querySelectorAll('iframe[data-doc]')) frame.srcdoc = frame.dataset.doc</script>
</body>
</html>
`
  return { html, w: Math.ceil(w * zoom), h: Math.ceil(h * zoom), zoom, at: boards.map(board => ({ x: board.x - left, y: board.y - top, w: board.w, h: board.h })) }
}

/**
 * The boards of a design's pages on one sheet, one page under another, each under its title: every
 * page places its boards from 0. A design of one page has no title but its own.
 */
function stacked<B extends Framed>(pages: readonly { title: string; boards: readonly B[] }[]): { boards: B[]; headings: Heading[] } {
  if (pages.length < 2) return { boards: pages.flatMap(page => page.boards), headings: [] }
  const boards: B[] = []
  const headings: Heading[] = []
  let y = 0
  for (const page of pages) {
    const left = Math.min(...page.boards.map(board => board.x))
    const top = Math.min(...page.boards.map(board => board.y))
    headings.push({ title: page.title, x: 0, y })
    const from = y + HEADING + TITLE
    boards.push(...page.boards.map(board => ({ ...board, x: board.x - left, y: board.y - top + from })))
    y = Math.max(...page.boards.map(board => board.y - top + from + board.h)) + BETWEEN
  }
  return { boards, headings }
}

/** The file of a sheet's picture, beside the page to print: the first is `sheet-1.png`. */
const sheetFile = (at: number): string => `sheet-${at + 1}.png`

/**
 * The sheets' pictures (`sheet-1.png`, … beside it) as a page to print: one page per board, each as
 * big as its board, showing the board's part of its sheet's picture. One picture of each sheet, so
 * Chrome draws once per page of the design however many boards it has.
 */
export function pagesOf(title: string, sheets: readonly Pick<Sheet, 'w' | 'h' | 'zoom' | 'at'>[]): string {
  const px = (n: number) => `${Math.round(n * 100) / 100}px`
  const boards = sheets.flatMap((sheet, at) => sheet.at.map(board => ({ ...board, src: sheetFile(at), width: sheet.w / sheet.zoom, height: sheet.h / sheet.zoom })))
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escaped(title)}</title>
<style>
html, body { margin: 0; }
div { overflow: hidden; break-after: page; }
img { display: block; }
${boards.map((board, at) => `@page p${at} { size: ${px(board.w)} ${px(board.h)}; margin: 0; }\n.p${at} { page: p${at}; width: ${px(board.w)}; height: ${px(board.h)}; }`).join('\n')}
</style>
</head>
<body>
${boards.map((board, at) => `<div class="p${at}"><img src="${board.src}" style="width: ${px(board.width)}; height: ${px(board.height)}; margin: ${px(-board.y)} 0 0 ${px(-board.x)}"></div>`).join('\n')}
</body>
</html>
`
}

/** Files as one zip, each deflated: what any computer opens. */
export function zip(files: readonly { name: string; bytes: Buffer }[], now = new Date()): Buffer {
  // MS-DOS time and date, as a zip keeps them.
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const parts: Buffer[] = []
  const entries: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const packed = deflateRawSync(file.bytes)
    // What both of a file's headers say: version 2.0, names in UTF-8, deflated, when, its checksum and its sizes.
    const facts = Buffer.alloc(26)
    facts.writeUInt16LE(20, 0)
    facts.writeUInt16LE(0x0800, 2)
    facts.writeUInt16LE(8, 4)
    facts.writeUInt16LE(time, 6)
    facts.writeUInt16LE(date, 8)
    facts.writeUInt32LE(crc32(file.bytes), 10)
    facts.writeUInt32LE(packed.length, 14)
    facts.writeUInt32LE(file.bytes.length, 18)
    facts.writeUInt16LE(name.length, 22)
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), facts, name, packed])
    // In the list at the zip's end, the same facts, then where the file starts.
    const where = Buffer.alloc(14)
    where.writeUInt32LE(offset, 10)
    entries.push(Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02, 20, 0]), facts, where, name]))
    parts.push(local)
    offset += local.length
  }
  const listed = Buffer.concat(entries)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(listed.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, listed, end])
}

/** What draws: a sheet as a PNG, and a page with that picture beside it as a PDF. Chrome does; a test gives its own. */
export interface Drawing {
  shoot: (html: string, size: Pick<Board, 'w' | 'h'>) => Promise<Buffer>
  print: (html: string, beside: Readonly<Record<string, Buffer>>) => Promise<Buffer>
}

const CHROME: Drawing = { shoot: (html, size) => shootBoard(html, size), print: (html, beside) => printPdf(html, beside) }

/**
 * A design as one file to keep ({@link ExportAs}), its boards in the views `states` says, by file: a
 * PNG of one page of it, `page`, the first when unsaid; a PDF or HTML of every page (#3453).
 * Throws, in words for the person, when a board is not written yet or Chrome cannot draw.
 */
export async function exportDesign(data: string, folder: string, design: Design, as: ExportAs, { states = {}, page }: { states?: Readonly<Record<string, unknown>>; page?: string | undefined } = {}, draw: Drawing = CHROME): Promise<Exported> {
  const shown = pagesIn(design).filter((each, at) => as !== 'png' || (page !== undefined ? each.id === page : at === 0))
  const read = await Promise.all(
    shown.map(async ({ id, title }) => ({
      title,
      boards: await Promise.all(
        boardsOn(design, id).map(async board => {
          const html = await readDesignFile(data, folder, board.file)
          if (html === undefined) throw new Error(`${board.title} is not written yet.`)
          return { board, html, state: stateOf(states[board.file]) }
        }),
      ),
    })),
  )
  const pages = read.filter(each => each.boards.length > 0)
  if (pages.length === 0) throw new Error(`this ${as === 'png' ? 'page' : 'design'} has no board yet.`)
  if (as === 'html') {
    const { boards, headings } = stacked(pages.map(({ title, boards }) => ({ title, boards: boards.map(({ board }) => ({ ...board, src: board.file })) })))
    const index = sheet(design.title, boards, Infinity, headings)
    const json = await readDesignFile(data, folder, DESIGN_FILE)
    return {
      name: `${folder}.zip`,
      type: 'application/zip',
      bytes: zip([
        { name: 'index.html', bytes: Buffer.from(index.html) },
        ...(json !== undefined ? [{ name: DESIGN_FILE, bytes: Buffer.from(json) }] : []),
        ...pages.flatMap(each => each.boards).map(({ board, html, state }) => ({ name: board.file, bytes: Buffer.from(standalone(html, state)) })),
      ]),
    }
  }
  const sheets = pages.map(({ boards }) =>
    sheet(
      design.title,
      boards.map(({ board, html, state }) => ({ ...board, doc: withBridge(html, state) })),
    ),
  )
  const pictures: Buffer[] = []
  // One after another: each is a Chrome of its own.
  for (const each of sheets) pictures.push(await draw.shoot(each.html, each))
  if (as === 'png') return { name: `${folder}.png`, type: 'image/png', bytes: pictures[0]! }
  return { name: `${folder}.pdf`, type: 'application/pdf', bytes: await draw.print(pagesOf(design.title, sheets), Object.fromEntries(pictures.map((picture, at) => [sheetFile(at), picture]))) }
}
