import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'

// Settings › Project › Logo's "Automatically find" (Suleiman's idea, Rom's name, 12-02): the app's
// own icon, looked for in the project's folder, else its GitHub owner's picture. The files are
// handed to the browser as they are: it draws the first it can into the logo's square, as a
// picture picked from the disk is (`pictureOf`), an SVG and an .ico too.

/** A picture found: where it was, and its bytes. */
export interface FoundPicture {
  /** Its path in the project's folder (`public/apple-touch-icon.png`), or the owner's on GitHub (`github.com/vikejs`). */
  from: string
  /** Its type, as a file of it is served (`image/png`). */
  type: string
  /** Its bytes, in base64. */
  data: string
}

/** The pictures the browser tries, best first. */
export const PICTURES_MAX = 5
/** The largest file taken: an icon is far smaller. */
export const PICTURE_BYTES_MAX = 512 * 1024
/** How deep in the folder icons are looked for: `packages/web/public/icon.png` is 3 folders down. */
const DEPTH = 3
/** How many folders are read at most, so a huge repo is not crawled. */
const FOLDERS_MAX = 400

const TYPES: Record<string, string> = { '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }

/**
 * A file's name as an icon's: the app's logo or icon first; then a home-screen icon, square but always
 * on a filled square of its own (Apple asks it of one), as vike's hammer on white (his try, 12-02); then a favicon.
 */
const KINDS: [RegExp, number][] = [
  [/^(app-?icon|icon|logo|mark)([-_.@]|\d|$)/i, 0],
  [/^(apple-touch-icon|android-chrome|maskable-icon|pwa)/i, 1],
  [/^favicon/i, 2],
]
/** A name that is another's mark, as a site's links have them (`icon-github.svg`): no app's own. */
const OTHERS = /github|gitlab|twitter|discord|slack|npm|google|facebook|linkedin|youtube|reddit|bluesky|mastodon|telegram|vercel|netlify|stripe|x-logo|logo-x\b/i

/** Its format: an SVG is drawn sharp at any size; an .ico is mostly a small one. */
const FORMATS: Record<string, number> = { '.svg': 0, '.png': 1, '.webp': 1, '.jpg': 2, '.jpeg': 2, '.ico': 3 }

/** Folders no app's icon is in: what is installed or built, and the apps it tests or shows (`test-deprecated-design`, `examples`, `playground-web`), whose logos are theirs. */
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target', 'tmp', '__tests__', '__fixtures__', 'snapshots'])
const OTHER_APPS = /^(tests?|examples?|fixtures|e2e|playgrounds?|demos?|boilerplates?|templates?|starters?|samples?)([-_.]|$)/i

interface Candidate {
  path: string
  kind: number
  format: number
  depth: number
  size: number
}

/** The icons in the folder `dir`, best first: by the format, the name's kind, how near the top, then the larger, then by path. */
export async function iconsIn(dir: string): Promise<string[]> {
  const found: Candidate[] = []
  let folders = 0
  const walk = async (folder: string, depth: number): Promise<void> => {
    if (folders++ >= FOLDERS_MAX) return
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    const deeper: string[] = []
    for (const entry of entries) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        // A hidden folder is no app's, but GitHub's own.
        if (depth < DEPTH && !SKIPPED.has(entry.name.toLowerCase()) && !OTHER_APPS.test(entry.name) && (!entry.name.startsWith('.') || entry.name === '.github')) deeper.push(path)
        continue
      }
      if (!entry.isFile()) continue
      const format = FORMATS[extname(entry.name).toLowerCase()]
      const kind = KINDS.find(([name]) => name.test(entry.name))?.[1]
      if (format === undefined || kind === undefined || OTHERS.test(entry.name)) continue
      const size = (await stat(path).catch(() => undefined))?.size ?? 0
      if (size > 0 && size <= PICTURE_BYTES_MAX) found.push({ path, kind, format, depth, size })
    }
    for (const next of deeper) await walk(next, depth + 1)
  }
  await walk(dir, 0)
  // An SVG first, sharp at any size and mostly with nothing behind it, whatever its name says.
  found.sort((a, b) => a.format - b.format || a.kind - b.kind || a.depth - b.depth || b.size - a.size || a.path.localeCompare(b.path))
  return found.map(one => one.path)
}

/** The GitHub owner's picture, for a project whose repository is on GitHub (`github.com/<owner>/<repo>`). */
export type FetchPicture = (url: string) => Promise<{ type: string; bytes: Uint8Array } | undefined>

const fetchPicture: FetchPicture = async url => {
  const answer = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  const type = answer.headers.get('content-type') ?? ''
  if (!answer.ok || !type.startsWith('image/')) return undefined
  return { type, bytes: new Uint8Array(await answer.arrayBuffer()) }
}

/**
 * The pictures that may be the project's mark, best first: its own icons in the folder `dir`,
 * then, for a repository on GitHub (`address`, `github.com/vikejs/vike`), its owner's picture.
 */
export async function picturesFor(dir: string, address: string | undefined, fetchOne: FetchPicture = fetchPicture): Promise<FoundPicture[]> {
  const pictures: FoundPicture[] = []
  for (const path of (await iconsIn(dir)).slice(0, PICTURES_MAX)) {
    const bytes = await readFile(path).catch(() => undefined)
    if (bytes) pictures.push({ from: relative(dir, path).split(sep).join('/'), type: TYPES[extname(path).toLowerCase()]!, data: bytes.toString('base64') })
  }
  const owner = address?.match(/^github\.com\/([^/]+)\//)?.[1]
  if (owner) {
    const avatar = await fetchOne(`https://github.com/${owner}.png?size=192`).catch(() => undefined)
    if (avatar && avatar.bytes.length <= PICTURE_BYTES_MAX) pictures.push({ from: `github.com/${owner}`, type: avatar.type, data: Buffer.from(avatar.bytes).toString('base64') })
  }
  return pictures
}
