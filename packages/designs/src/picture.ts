import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveChromePath } from '@openagt/browser'
import type { Board } from './design.js'

/** How long Chrome may take to draw one page. */
const SHOOT_MS = 60_000

/** The hosts a board may load from, as the canvas would: Google Fonts' stylesheets and font files. */
export const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'] as const

/** How Chrome looks up names while it draws a board: every name as not found, but the font hosts'. */
export const HOST_RULES = ['MAP * ~NOTFOUND', ...FONT_HOSTS.map(host => `EXCLUDE ${host}`)].join(', ')

/**
 * A page drawn by a headless Chrome of its own, on a throwaway profile: as a PNG, the window the
 * size asked, the picture `scale` times as wide and as tall when one is said; or printed as a PDF,
 * its pages the sizes the page's own CSS says. Its scripts run;
 * nothing is fetched but web fonts ({@link FONT_HOSTS}): every other name it would look up is
 * answered as not found. `beside`: files written next to the page, for it to show (`0.png`).
 */
async function chromeDraws(html: string, as: { png: Pick<Board, 'w' | 'h'>; scale?: number } | { pdf: true }, env: NodeJS.ProcessEnv, beside: Readonly<Record<string, Buffer>> = {}): Promise<Buffer> {
  const chrome = resolveChromePath(env)
  if (chrome === undefined) throw new Error('no Chrome on this computer to draw the board with: set CHROME_PATH')
  const dir = await mkdtemp(join(tmpdir(), 'designs-shoot-'))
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
      ...('png' in as ? [`--window-size=${Math.round(as.png.w)},${Math.round(as.png.h)}`, ...(as.scale !== undefined ? [`--force-device-scale-factor=${as.scale}`] : []), `--screenshot=${out}`] : [`--print-to-pdf=${out}`, '--no-pdf-header-footer']),
      pathToFileURL(page).href,
    ]
    const failed = await new Promise<(Error & { killed?: boolean }) | null>(resolve => {
      const child = execFile(chrome, args, { timeout: SHOOT_MS }, err => resolve(err))
      // Chrome says when the file is written. Closing itself after that is not waited for: with no screen to draw on, it takes ten seconds to give up.
      let said = ''
      child.stderr?.on('data', (chunk: Buffer | string) => {
        said = (said + String(chunk)).slice(-200)
        if (!said.includes('written to file')) return
        resolve(null)
        child.kill('SIGKILL')
      })
    })
    if (failed === null) return await readFile(out)
    // One that wrote the file whole and then failed to close drew it all the same; one stopped for taking too long did not.
    const drawn = failed.killed ? undefined : await readFile(out).catch(() => undefined)
    if (drawn === undefined || drawn.length === 0) throw failed
    return drawn
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

/** A picture of a board: its page drawn at the board's size, as a PNG. Its scripts run, as on the canvas. */
export function shootBoard(html: string, board: Pick<Board, 'w' | 'h'>, env: NodeJS.ProcessEnv = process.env): Promise<Buffer> {
  return chromeDraws(html, { png: board }, env)
}

/** A board's picture drawn small, for a design's card: the board at its size, the picture half as wide and as tall, the smallest Chrome draws a page. */
export function shootSmall(html: string, board: Pick<Board, 'w' | 'h'>, env: NodeJS.ProcessEnv = process.env): Promise<Buffer> {
  return chromeDraws(html, { png: board, scale: 0.5 }, env)
}

/** A page printed as a PDF, the files `beside` it for it to show: its pages are as big as its own CSS says (`@page`). */
export function printPdf(html: string, beside: Readonly<Record<string, Buffer>>, env: NodeJS.ProcessEnv = process.env): Promise<Buffer> {
  return chromeDraws(html, { pdf: true }, env, beside)
}
