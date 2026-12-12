import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveChromePath } from '@openagt/browser'
import type { Board } from './design.js'

/** How long Chrome may take to draw one board. */
const SHOOT_MS = 60_000

/** The hosts a board may load from, as the canvas would: Google Fonts' stylesheets and font files. */
export const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'] as const

/** How Chrome looks up names while it draws a board: every name as not found, but the font hosts'. */
export const HOST_RULES = ['MAP * ~NOTFOUND', ...FONT_HOSTS.map(host => `EXCLUDE ${host}`)].join(', ')

/**
 * A picture of a board: its page drawn by a headless Chrome of its own, on a throwaway profile, at
 * the board's size, as a PNG. Its scripts run, as on the canvas; nothing is fetched but its web
 * fonts ({@link FONT_HOSTS}): every other name it would look up is answered as not found.
 */
export async function shootBoard(html: string, board: Pick<Board, 'w' | 'h'>, env: NodeJS.ProcessEnv = process.env): Promise<Buffer> {
  const chrome = resolveChromePath(env)
  if (chrome === undefined) throw new Error('no Chrome on this computer to draw the board with: set CHROME_PATH')
  const dir = await mkdtemp(join(tmpdir(), 'designs-shoot-'))
  try {
    const page = join(dir, 'board.html')
    const shot = join(dir, 'board.png')
    await writeFile(page, html)
    const args = [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      `--host-resolver-rules=${HOST_RULES}`,
      `--user-data-dir=${join(dir, 'profile')}`,
      `--window-size=${Math.round(board.w)},${Math.round(board.h)}`,
      // Time for its scripts to draw before the picture is taken.
      '--virtual-time-budget=2000',
      `--screenshot=${shot}`,
      pathToFileURL(page).href,
    ]
    await new Promise<void>((resolve, reject) => execFile(chrome, args, { timeout: SHOOT_MS }, err => (err ? reject(err) : resolve())))
    return await readFile(shot)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
