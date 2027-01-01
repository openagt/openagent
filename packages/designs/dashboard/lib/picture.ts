import type { ModuleHost } from '@openagt/ui/module'
import { designsClient, type BoardAt } from './client.js'

// A board's picture, for the person to keep: the server draws the board as put (a Chrome of its
// computer does), and the page downloads the PNG or puts it on the clipboard. A board is a frame of
// no origin, so the page itself cannot draw one.

/** How the board is shown now: what its picture is drawn in. */
export interface Shown {
  state?: string | undefined
  /** A page board's width and height as the page shows it. */
  width?: number | undefined
  height?: number | undefined
}

/** A board's picture, as a PNG. Throws, in words for the person, when it cannot be drawn. */
export async function boardPng(host: Pick<ModuleHost, 'call'>, at: BoardAt, shown: Shown = {}): Promise<Blob> {
  const drawn = await designsClient(host).picture(at.projectId, {
    folder: at.folder,
    file: at.file,
    ...(shown.state !== undefined ? { state: shown.state } : {}),
    ...(shown.width !== undefined ? { width: shown.width } : {}),
    ...(shown.height !== undefined ? { height: shown.height } : {}),
  })
  if (!drawn.ok) throw new Error(drawn.error)
  const bytes = Uint8Array.from(atob(drawn.png), char => char.charCodeAt(0))
  return new Blob([bytes], { type: 'image/png' })
}

/** The name a board's picture is downloaded as: its design's folder and its file, `2026-12-11_cart-a.png`. */
export const pngName = (at: Pick<BoardAt, 'folder' | 'file'>): string => `${at.folder}-${at.file.replace(/\.html$/, '')}.png`

/** Hand the person a file to keep, as a link pressed does. */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Put a picture on the clipboard, to paste elsewhere: handed over as a promise, so the browser takes it as the press's own. */
export async function copyPng(png: Promise<Blob>): Promise<void> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('Could not copy the picture: the browser does not allow it on this page. Download it instead.')
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}
