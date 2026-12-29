// An image file a pane shows as itself rather than as its bytes: the Files pane's file, and the
// Changes pane's file as it was and as it is. Sent to the page whole, as a `data:` address, so the
// page shows it from the read it already makes, with nothing to serve beside it. An SVG drawn by an
// `<img>` runs no script of its own.

/** The media type of each kind of image file a page shows, by its extension. */
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
}

/** The most bytes of an image a page is sent whole: a full-page screenshot, not a video. */
export const IMAGE_FILE_MAX_BYTES = 10 * 1024 * 1024

/** The media type of the image file `path` names by its extension; none for any other file. */
export function imageFileType(path: string): string | undefined {
  const dot = path.lastIndexOf('.')
  return dot === -1 || dot < path.lastIndexOf('/') ? undefined : IMAGE_TYPES[path.slice(dot + 1).toLowerCase()]
}

/** The image file `path`'s bytes as a `data:` address a page shows it from; none for a file that is no image, or one too large to send. */
export function imageDataUrl(path: string, bytes: Buffer): string | undefined {
  const type = imageFileType(path)
  if (type === undefined || bytes.length > IMAGE_FILE_MAX_BYTES) return undefined
  return `data:${type};base64,${bytes.toString('base64')}`
}
