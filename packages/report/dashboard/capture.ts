import { domToCanvas, type Options } from 'modern-screenshot'

// A picture of the page, taken with no prompt: the page's own elements and styles, which a page may
// always read of itself, drawn into a canvas (`modern-screenshot`). Nothing is read off the screen,
// so it works on every address the dashboard opens on. What the page may not read comes out blank:
// another origin's frame, as a design's board is.

/** The attribute on every element of the plugin's own: none of them is in a picture. */
export const OWN = 'data-report-own'

/** A part of the window, in CSS pixels from its top left corner. */
export interface Area {
  x: number
  y: number
  width: number
  height: number
}

/** A picture taken: its pixels, and how many of them a CSS pixel of what it shows is wide. */
export interface Picture {
  canvas: HTMLCanvasElement
  ratio: number
}

/** How a page is drawn into a canvas: `modern-screenshot`'s, unless a test gives its own. */
export type Draw = (node: HTMLElement, options: Options) => Promise<HTMLCanvasElement>

/** Whether `node` is drawn: everything but the plugin's own elements. */
export function inPicture(node: Node): boolean {
  return !(node instanceof Element && node.hasAttribute(OWN))
}

/**
 * The page as the person sees it, the window's size at the screen's pixel ratio, without the
 * plugin's own elements; with an `area`, that part of it alone.
 */
export async function capturePage(area?: Area, draw: Draw = domToCanvas): Promise<Picture> {
  const ratio = window.devicePixelRatio || 1
  const page = await draw(document.documentElement, {
    width: window.innerWidth,
    height: window.innerHeight,
    scale: ratio,
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    filter: inPicture,
    // What a list or a pane was scrolled to is what the person sees.
    features: { restoreScrollPosition: true },
  })
  return { canvas: area ? cropped(page, area, ratio) : page, ratio }
}

/** The part `area` of a picture taken at `ratio`, cut at the picture's edges. */
export function cropped(picture: HTMLCanvasElement, area: Area, ratio: number): HTMLCanvasElement {
  const x = Math.max(0, Math.round(area.x * ratio))
  const y = Math.max(0, Math.round(area.y * ratio))
  const width = Math.min(picture.width - x, Math.round(area.width * ratio))
  const height = Math.min(picture.height - y, Math.round(area.height * ratio))
  const part = document.createElement('canvas')
  part.width = width
  part.height = height
  part.getContext('2d')!.drawImage(picture, x, y, width, height, 0, 0, width, height)
  return part
}

/** A canvas as a PNG file. */
export function pngOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The picture could not be made into a PNG.'))), 'image/png'))
}
