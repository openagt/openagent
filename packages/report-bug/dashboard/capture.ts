import { domToCanvas, type Options } from 'modern-screenshot'

// A picture of the page, taken with no prompt: the page's own elements and styles, which a page may
// always read of itself, drawn into a canvas (`modern-screenshot`). Nothing is read off the screen,
// so it works on every address the dashboard opens on. What the page may not read comes out blank:
// another origin's frame, as a design's board is.
//
// Drawing an element costs reading its styles, so only what is in sight is drawn: an element that
// stands wholly outside the window (or the area taken) is drawn empty, its size kept so that nothing
// in sight moves. On a long session, that is most of the page.

/** The attribute on every element of the plugin's own: none of them is in a picture. */
export const OWN = 'data-report-bug-own'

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
  /** A frame the page may not read is in it, and came out blank: only the screen itself shows it. */
  blank?: true
}

/** How a page is drawn into a canvas: `modern-screenshot`'s, unless a test gives its own. */
export type Draw = (node: HTMLElement, options: Options) => Promise<HTMLCanvasElement>

/** Whether `node` is drawn: everything but the plugin's own elements. */
export function inPicture(node: Node): boolean {
  return !(node instanceof Element && node.hasAttribute(OWN))
}

/** The whole window, as an area. */
function windowArea(): Area {
  return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }
}

/** Whether a box meets `area`, its edges included. */
function meets(box: { left: number; top: number; right: number; bottom: number }, area: Area): boolean {
  return box.left <= area.x + area.width && box.right >= area.x && box.top <= area.y + area.height && box.bottom >= area.y
}

/**
 * What is drawn of a picture of `area`: what {@link inPicture} draws, but nothing inside an element
 * that stands wholly outside `area`. That element is still drawn, empty: the size it is drawn at is
 * its own, so what is beside it stays where it is.
 */
export function inSight(area: Area): (node: Node) => boolean {
  const holding = holdingEscapers(area)
  const outside = new Map<Element, boolean>()
  const standsOutside = (element: HTMLElement): boolean => {
    let found = outside.get(element)
    if (found === undefined) outside.set(element, (found = !holding.has(element) && outsideOf(element, area)))
    return found
  }
  return node => inPicture(node) && !(node.parentElement instanceof HTMLElement && standsOutside(node.parentElement))
}

/** Whether nothing of `element` (what overflows it included) is in `area`, and emptied, it keeps its size. */
function outsideOf(element: HTMLElement, area: Area): boolean {
  if (element === document.documentElement || element === document.body) return false
  const { display } = getComputedStyle(element)
  // Not drawn at all.
  if (display === 'none') return true
  // No box of its own, or one its content sizes: emptied, what follows it on its line would move. A
  // table's parts share the widths of its columns.
  if (display === 'contents' || display === 'inline' || display.startsWith('table')) return false
  const box = element.getBoundingClientRect()
  return !meets({ left: box.left, top: box.top, right: box.left + Math.max(box.width, element.scrollWidth), bottom: box.top + Math.max(box.height, element.scrollHeight) }, area)
}

/**
 * The elements that hold one in `area` that is drawn away from them, so is not in their box: placed
 * on the window or on another element, or moved by a transform. Their content is drawn, wherever
 * they stand.
 */
function holdingEscapers(area: Area): Set<Element> {
  const holding = new Set<Element>()
  for (const element of document.body.getElementsByTagName('*')) {
    const { position, transform } = getComputedStyle(element)
    if (position !== 'fixed' && position !== 'absolute' && transform === 'none') continue
    if (!meets(element.getBoundingClientRect(), area)) continue
    for (let up = element.parentElement; up && !holding.has(up); up = up.parentElement) holding.add(up)
  }
  return holding
}

/**
 * The page as the person sees it, the window's size at the screen's pixel ratio, without the
 * plugin's own elements; with an `area`, that part of it alone. Only what is in sight, or in the
 * area, is drawn.
 */
export async function capturePage(area?: Area, draw: Draw = domToCanvas): Promise<Picture> {
  const ratio = window.devicePixelRatio || 1
  const page = await draw(document.documentElement, {
    width: window.innerWidth,
    height: window.innerHeight,
    scale: ratio,
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    filter: inSight(area ?? windowArea()),
    // What a list or a pane was scrolled to is what the person sees.
    features: { restoreScrollPosition: true },
  })
  return { canvas: area ? cropped(page, area, ratio) : page, ratio, ...(hasUnreadFrame(area) ? { blank: true as const } : {}) }
}

/** Whether a frame the page may not read (another origin's, or a sandboxed one, as a design's board) stands in `area`, or in the window. */
export function hasUnreadFrame(area: Area = windowArea()): boolean {
  return [...document.querySelectorAll('iframe')].some(frame => {
    if (frame.contentDocument !== null) return false
    const rect = frame.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && rect.left < area.x + area.width && rect.right > area.x && rect.top < area.y + area.height && rect.bottom > area.y
  })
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

/**
 * Once the browser has shown what was just changed: a capture holds the page while it draws, so what
 * says it is under way is shown first.
 */
export function shown(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

/** A canvas as a PNG file. */
export function pngOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The picture could not be made into a PNG.'))), 'image/png'))
}
