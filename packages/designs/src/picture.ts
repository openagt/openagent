import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveChromePath } from '@openagt/util-chrome'
import type { Board } from './design.js'

/** How long Chrome may take to draw one page. */
const SHOOT_MS = 60_000
/** How long the processes of a Chrome that has drawn may take to go. */
const GONE_MS = 2_000

/** The hosts a board may load from, as the canvas would: Google Fonts' stylesheets and font files. */
export const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'] as const

/** How Chrome looks up names while it draws a board: every name as not found, but the font hosts'. */
export const HOST_RULES = ['MAP * ~NOTFOUND', ...FONT_HOSTS.map(host => `EXCLUDE ${host}`)].join(', ')

/**
 * A page drawn by a headless Chrome of its own, on a throwaway profile: as a PNG, the window the
 * size asked; or printed as a PDF, its pages the sizes the page's own CSS says. Its scripts run;
 * nothing is fetched but web fonts ({@link FONT_HOSTS}): every other name it would look up is
 * answered as not found. `beside`: files written next to the page, for it to show (`0.png`).
 */
async function chromeDraws(html: string, as: { png: Pick<Board, 'w' | 'h'> } | { pdf: true }, env: NodeJS.ProcessEnv, beside: Readonly<Record<string, Buffer>> = {}): Promise<Buffer> {
  const chrome = resolveChromePath(env)
  if (chrome === undefined) throw new Error('no Chrome on this computer to draw the board with: set CHROME_PATH')
  // Short, and Chrome's own temporary folder too: it makes a socket there, and on Linux does not start where that
  // socket's path is over 107 characters, as in a session's scratch folder under a long user name.
  const dir = await mkdtemp(join(process.platform === 'linux' ? '/tmp' : tmpdir(), 'designs-shoot-'))
  try {
    const page = join(dir, 'board.html')
    const out = join(dir, 'png' in as ? 'out.png' : 'out.pdf')
    await writeFile(page, html)
    for (const [name, bytes] of Object.entries(beside)) await writeFile(join(dir, name), bytes)
    const args = [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      `--host-resolver-rules=${HOST_RULES}`,
      `--user-data-dir=${join(dir, 'profile')}`,
      // Time for its scripts to draw before the picture is taken.
      '--virtual-time-budget=2000',
      ...('png' in as ? [`--window-size=${Math.round(as.png.w)},${Math.round(as.png.h)}`, `--screenshot=${out}`] : [`--print-to-pdf=${out}`, '--no-pdf-header-footer']),
      pathToFileURL(page).href,
    ]
    const started = Date.now()
    const failed = await new Promise<(Error & { killed?: boolean }) | null>(resolve => {
      // Answered once Chrome's own processes are gone too: one left would write in the folder again after it is removed.
      let written = false
      const child = execFile(chrome, args, { timeout: SHOOT_MS, env: { ...process.env, TMPDIR: dir } }, err => resolve(written ? null : err))
      // Chrome says when the file is written. Closing itself after that is not waited for: with no screen to draw on, it takes ten seconds to give up.
      let said = ''
      child.stderr?.on('data', (chunk: Buffer | string) => {
        said = (said + String(chunk)).slice(-200)
        if (!said.includes('written to file')) return
        written = true
        child.kill('SIGKILL')
        // One of its processes that will not go is waited for no longer than this.
        setTimeout(() => resolve(null), GONE_MS).unref()
      })
    })
    // One that wrote the file whole and then failed to close drew it all the same; one stopped for taking too long did not.
    const drawn = failed?.killed ? undefined : await readFile(out).catch(() => undefined)
    if (drawn !== undefined && drawn.length > 0) return drawn
    // Chrome told to stop may close as if all went well: how long it took says it was stopped.
    if (Date.now() - started >= SHOOT_MS) throw new Error(`Chrome took longer than ${SHOOT_MS / 1000} seconds: a script in a board may never end`)
    // What Chrome said last, after the line that holds the whole command.
    const said = failed?.message.trim().split('\n').slice(1).at(-1)
    throw new Error(said ? `Chrome failed: ${said}` : 'Chrome closed without an error message')
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

/** A picture of a board: its page drawn at the board's size, as a PNG. Its scripts run, as on the canvas. */
export function shootBoard(html: string, board: Pick<Board, 'w' | 'h'>, env: NodeJS.ProcessEnv = process.env): Promise<Buffer> {
  return chromeDraws(html, { png: board }, env)
}

/**
 * How big a board's small picture is: the board's shape, its longest side `side` pixels at most
 * (the step its card asks for, `thumb-sides.ts`), half the board at most.
 */
export function smallSize(board: Pick<Board, 'w' | 'h'>, side: number): { w: number; h: number; scale: number } {
  const scale = Math.min(0.5, side / Math.max(board.w, board.h))
  return { w: Math.max(1, Math.round(board.w * scale)), h: Math.max(1, Math.round(board.h * scale)), scale }
}

/**
 * A board's picture drawn small, for a design's card ({@link smallSize}): its page in a frame of
 * the board's size, so it lays out as on the canvas, the frame scaled down to the picture's size. A
 * tall page is drawn whole, as long as its card asks, not as tall as half the page.
 */
export function shootSmall(html: string, board: Pick<Board, 'w' | 'h'>, side: number, env: NodeJS.ProcessEnv = process.env): Promise<Buffer> {
  const small = smallSize(board, side)
  const frame = `<!doctype html><html><body style="margin:0;overflow:hidden"><iframe src="frame.html" style="display:block;border:0;width:${Math.round(board.w)}px;height:${Math.round(board.h)}px;transform:scale(${small.scale});transform-origin:0 0"></iframe></body></html>`
  return chromeDraws(frame, { png: small }, env, { 'frame.html': Buffer.from(html) })
}

/** A page printed as a PDF, the files `beside` it for it to show: its pages are as big as its own CSS says (`@page`). */
export function printPdf(html: string, beside: Readonly<Record<string, Buffer>>, env: NodeJS.ProcessEnv = process.env): Promise<Buffer> {
  return chromeDraws(html, { pdf: true }, env, beside)
}
