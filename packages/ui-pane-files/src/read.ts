import { cutToPreview, readConfinedFile } from '@openagt/ui/checkout-file'
import { imageDataUrl } from '@openagt/ui/image-file'

// One file of a checkout, as the Files pane shows it (#828).

/** One file's contents for the Files pane (#828). */
export interface FileContent {
  /** The repo-relative path asked for. */
  path: string
  /** The file's text, cut at {@link MAX_PREVIEW_LINES}. Empty when binary. */
  text: string
  /** The file was longer than the cap and was cut. */
  truncated: boolean
  /** Not UTF-8 text, so there is nothing to render as text. */
  binary: boolean
  /** An image file, as a `data:` address the pane draws it from; an SVG has its text as well. Absent for one too large to send. */
  image?: string
}

/**
 * What the pane shows of a file, from its bytes on disk or in a commit: an image file as its
 * picture, and its text when it has one (an SVG); nothing as text when it is not text (a NUL in it),
 * else its text without the newline that ends it, cut to the preview.
 */
export function fileContent(path: string, raw: Buffer): FileContent {
  const image = imageDataUrl(path, raw)
  const shown = image !== undefined ? { image } : {}
  if (raw.includes(0)) return { path, text: '', truncated: false, binary: true, ...shown }
  const { body, truncated } = cutToPreview(raw.toString().replace(/\n$/, ''))
  return { path, text: body, truncated, binary: false, ...shown }
}

/**
 * One file's contents (#828). Null when the path is unsafe, outside the checkout, or unreadable.
 * Read from the resolved checkout, so a session's pane shows its worktree's copy rather than the
 * project root's (#815).
 */
export async function readFileContent(cwd: string, path: string): Promise<FileContent | null> {
  const raw = await readConfinedFile(cwd, path)
  return raw ? fileContent(path, raw) : null
}
