import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DriverEvent, KeptImage } from './agent.js'
import { keepAnyImage, SESSION_IMAGE_MAX_BYTES } from './images.js'

// The images of a session's, kept by its log as they were when the agent saw them, so the chat shows
// them after their files have gone (a screenshot in a folder the agent deletes, a copy that is
// reclaimed): the images a call gave back to the agent (a file it read, a screenshot a tool took),
// the image files a call made (a write, an edit, a command that wrote one), and the image files a
// message of the agent's names (`![chart](chart.png)`, `<img src="logo.svg">`) or hands over
// (`[Download](sandbox:/home/me/chart.png)`, as ChatGPT's models link a file they give), by the path the
// message wrote, the session's copy's when it is relative. Each is kept in this computer's image
// store (`images.ts`), and the diary line names it there.

/** A file's name that says it is an image. */
const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|svg)$/i

/** The image files' names in a call's words (a command, a path): what the call may have made. */
const IMAGE_WORDS = /[^\s'"`<>|;&()=,]+\.(?:png|jpe?g|gif|webp|svg)(?![\w-])/gi

/** The folders a command goes into first (`cd /tmp/shots && …`): where the names after it are. */
const CD = /(?:^|[;&|(]\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&|)]+)/g

/** The most images kept of one call, and of one message: past them, the rest are not. */
const MOST = 12

/** How long before the call was seen a file it made may say it was changed: the clock of a file system is coarse. */
const SLACK_MS = 1000

/**
 * The addresses of the images a message in markdown names that may be files (`![alt](src)`,
 * `![alt](<a name with spaces.png>)`, `<img src="…">`): any address but one with a scheme, a `file:` or
 * `sandbox:` one aside. And the image files it hands over by a link (`[words](sandbox:/home/me/chart.png)`).
 */
export function namedImages(text: string): string[] {
  const named = [...text.matchAll(/!\[[^\]]*\]\((?:<([^<>\n]+)>|([^\s)]+))(?: +"[^"]*")?\)/g)].map(found => found[1] ?? found[2]!)
  for (const tag of text.match(/<img\b[^>]*>/gi) ?? []) {
    const src = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    if (src) named.push(src[1] ?? src[2]!)
  }
  for (const found of text.matchAll(/\]\((?:<(sandbox:[^<>\n]+)>|(sandbox:(?:[^\s()]|\([^\s()]*\))+))(?: +"[^"]*")?\)/g)) {
    const address = found[1] ?? found[2]!
    if (IMAGE_FILE.test(address)) named.push(address)
  }
  return [...new Set(named.filter(address => address !== '' && (!/^[a-z][a-z\d+.-]*:/i.test(address) || /^(?:file|sandbox):/i.test(address))))]
}

/** The file an image's address in a message is, on this computer; none for a relative one with no folder to read it in. */
function fileOf(address: string, cwd: string | undefined): string | undefined {
  if (/^file:/i.test(address)) {
    try {
      return fileURLToPath(address)
    } catch {
      return undefined
    }
  }
  let path = address.replace(/^sandbox:/, '').replace(/[?#].*$/, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // Written with a bare `%`: the name as it is.
  }
  if (isAbsolute(path)) return path
  return cwd === undefined ? undefined : resolve(cwd, path)
}

/** The session's images, as its log records its events: what to name on the line of each. */
export class SessionImages {
  /** The calls whose words name an image file, by their ids: when each was seen, and its words. */
  private readonly calls = new Map<string, { words: string; at: number }>()

  constructor(
    /** The folder the agent works in: where a relative name is. */
    private readonly cwd: string | undefined,
    private readonly keep: (bytes: Buffer) => Promise<string | undefined> = bytes => keepAnyImage(bytes),
    private readonly now: () => number = Date.now,
  ) {}

  /** What the line of `event` names of the session's images: none for an event that has none. */
  async of(event: DriverEvent): Promise<KeptImage[]> {
    if (event.type === 'action') {
      const words = event.whole ?? event.detail
      if (event.id !== undefined && words !== undefined && words.match(IMAGE_WORDS)) this.calls.set(event.id, { words, at: this.now() })
      return []
    }
    if (event.type === 'output') return this.ofCall(event)
    if (event.type === 'text') return this.ofMessage(event.text)
    return []
  }

  /** What a call gave back to the agent, and the image files it made: those whose file changed since it was seen. */
  private async ofCall(event: Extract<DriverEvent, { type: 'output' }>): Promise<KeptImage[]> {
    const call = this.calls.get(event.id)
    this.calls.delete(event.id)
    const kept = new Kept()
    // A call on one image file (a read) gave back that file: its name is the call's words.
    const path = call !== undefined && !/\n/.test(call.words) && IMAGE_FILE.test(call.words.trim()) ? call.words.trim() : undefined
    for (const seen of event.seen ?? []) {
      if ('data' in seen) kept.add(await this.keep(Buffer.from(seen.data, 'base64')), path)
      else kept.add(await this.keepFile(fileOf(seen.path, this.cwd)), seen.path)
    }
    for (const change of event.changed ?? []) if (IMAGE_FILE.test(change.path)) kept.add(await this.keepFile(fileOf(change.path, this.cwd)), change.path)
    if (call !== undefined) {
      const folders = [this.cwd, ...[...call.words.matchAll(CD)].map(found => fileOf(found[1]!.replace(/^["']|["']$/g, ''), this.cwd))].filter(folder => folder !== undefined)
      for (const name of [...new Set(call.words.match(IMAGE_WORDS))].slice(0, MOST)) {
        for (const folder of folders) {
          const file = isAbsolute(name) ? name : resolve(folder, name)
          const made = await stat(file).then(
            found => found.isFile() && found.mtimeMs >= call.at - SLACK_MS,
            () => false,
          )
          if (!made) continue
          kept.add(await this.keepFile(file), name)
          break
        }
      }
    }
    return kept.list
  }

  /** The image files a message names, each by its address as the message wrote it: two addresses of one image are two. */
  private async ofMessage(text: string): Promise<KeptImage[]> {
    const kept: KeptImage[] = []
    for (const address of namedImages(text).slice(0, MOST)) {
      const name = await this.keepFile(fileOf(address, this.cwd))
      if (name !== undefined) kept.push({ name, path: address })
    }
    return kept
  }

  /** Keep the file `file` when it is an image the store keeps, of no more bytes than it takes; never read past that. */
  private async keepFile(file: string | undefined): Promise<string | undefined> {
    if (file === undefined) return undefined
    const found = await stat(file).catch(() => undefined)
    if (found === undefined || !found.isFile() || found.size > SESSION_IMAGE_MAX_BYTES) return undefined
    const bytes = await readFile(file).catch(() => undefined)
    return bytes === undefined ? undefined : this.keep(bytes)
  }
}

/** The images a call's line names, each once: two names for one image are one. */
class Kept {
  readonly list: KeptImage[] = []

  add(name: string | undefined, path: string | undefined): void {
    if (name === undefined || this.list.length >= MOST || this.list.some(image => image.name === name)) return
    this.list.push({ name, ...(path !== undefined ? { path } : {}) })
  }
}
