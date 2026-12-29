import { open } from 'node:fs/promises'
import { join } from 'node:path'

// What a project is, read in its folder (#2536), for the Overview's Projects card when the person
// wrote no description of their own: the first paragraph of prose of its README, else the
// description its package manifest gives. Read on this computer, with no network: the git host's
// "About" says much the same and would need an account.

/** What was read, and in which file, so the card can say it was not written by hand. */
export interface ReadDescription {
  text: string
  /** The file it was read in, by its name in the project's folder (`README.md`). */
  from: string
}

/** How much of a file is read: a README's first paragraph is near its top, and some READMEs are huge. */
export const READ_BYTES = 64 * 1024

/** The longest description read: cut at a sentence, else a word, past it. */
export const READ_DESCRIPTION_MAX = 300

/** The files tried, in this order: a README, then a package's manifest. */
const READMES = ['README.md', 'readme.md', 'Readme.md', 'README.markdown', 'README.rst', 'README.txt', 'README']

/** Reads the start of a file in the project's folder: undefined where there is none. */
export type ReadStart = (path: string) => Promise<string | undefined>

/** The first {@link READ_BYTES} of the file at `path`, as text; undefined where there is no file to read. */
export const readStart: ReadStart = async path => {
  const file = await open(path).catch(() => undefined)
  if (!file) return undefined
  try {
    const buffer = Buffer.alloc(READ_BYTES)
    const { bytesRead } = await file.read(buffer, 0, READ_BYTES, 0)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } catch {
    // A folder by the name, or a file that cannot be read.
    return undefined
  } finally {
    await file.close()
  }
}

/** What the project at `dir` is, as its own files say; undefined where none says. Never throws. */
export async function describedIn(dir: string, read: ReadStart = readStart): Promise<ReadDescription | undefined> {
  for (const name of READMES) {
    const readme = await read(join(dir, name)).catch(() => undefined)
    if (readme === undefined) continue
    const text = firstParagraph(readme)
    if (text) return { text: shortened(text), from: name }
    // A README with no prose: the manifest may still say.
    break
  }
  for (const [name, said] of MANIFESTS) {
    const manifest = await read(join(dir, name)).catch(() => undefined)
    const text = manifest === undefined ? undefined : said(manifest)?.trim()
    if (text) return { text: shortened(oneLine(text)), from: name }
  }
  return undefined
}

/** The package manifests tried after the README, each with how its description is read. */
const MANIFESTS: [string, (text: string) => string | undefined][] = [
  ['package.json', text => {
    try {
      const parsed: unknown = JSON.parse(text)
      const description = typeof parsed === 'object' && parsed !== null ? (parsed as { description?: unknown }).description : undefined
      return typeof description === 'string' ? description : undefined
    } catch {
      return undefined
    }
  }],
  ['pyproject.toml', text => tomlDescription(text, ['project', 'tool.poetry'])],
  ['Cargo.toml', text => tomlDescription(text, ['package'])],
]

/** The `description = "…"` of one of `tables` in a TOML file: enough of TOML for a manifest's one-line string. */
function tomlDescription(text: string, tables: string[]): string | undefined {
  let table = ''
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(line)
    if (header) {
      table = header[1]!.trim()
      continue
    }
    if (!tables.includes(table)) continue
    const value = /^\s*description\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(#.*)?$/.exec(line)
    if (value) return value[1] !== undefined ? value[1].replace(/\\(["\\])/g, '$1').replace(/\\n/g, ' ') : value[2]
  }
  return undefined
}

/**
 * The first paragraph of prose of a README: past front matter, headings, badges and pictures, HTML,
 * code, tables, quotes, lists and rules, its Markdown links and marks read as their words.
 */
export function firstParagraph(readme: string): string | undefined {
  const lines = readme.replace(/^\uFEFF/, '').split(/\r?\n/)
  let at = 0
  // Front matter: `---` on the first line, to the next `---`.
  if (/^(---|\+\+\+)\s*$/.test(lines[0] ?? '')) {
    const end = lines.findIndex((line, index) => index > 0 && /^(---|\+\+\+)\s*$/.test(line))
    if (end > 0) at = end + 1
  }
  let fence: string | undefined
  let inComment = false
  let inHtml = false
  const paragraph: string[] = []
  for (; at < lines.length; at++) {
    const line = lines[at]!
    const trimmed = line.trim()
    if (inComment) {
      if (trimmed.includes('-->')) inComment = false
      continue
    }
    if (fence !== undefined) {
      if (trimmed.startsWith(fence)) fence = undefined
      continue
    }
    if (paragraph.length > 0 && (trimmed === '' || startsOther(trimmed))) break
    if (trimmed === '') {
      inHtml = false
      continue
    }
    const opened = /^(```+|~~~+)/.exec(trimmed)
    if (opened) {
      fence = opened[1]!
      continue
    }
    if (trimmed.startsWith('<!--')) {
      if (!trimmed.includes('-->')) inComment = true
      continue
    }
    // An HTML block runs to the next empty line (a centred logo and its badges).
    if (/^<\/?[a-zA-Z]/.test(trimmed)) {
      inHtml = true
      continue
    }
    if (inHtml) continue
    // A heading underlined (`Title` over `=====`): the line under it says so.
    if (/^(=+|-+)\s*$/.test(lines[at + 1]?.trim() ?? '') && paragraph.length === 0) {
      at++
      continue
    }
    if (startsOther(trimmed) || onlyPictures(trimmed)) continue
    paragraph.push(trimmed)
  }
  const text = inWords(paragraph.join(' '))
  return text.length > 0 ? text : undefined
}

/** A line that is no paragraph's: a heading, a quote, a list's item, a table's row, a rule, a link's definition, or an rST directive. */
function startsOther(line: string): boolean {
  return /^(#{1,6}(\s|$)|>|[-*+]\s|\d+[.)]\s|\||(-{3,}|\*{3,}|_{3,}|={3,})\s*$|\[[^\]]+\]:\s|\.\.\s|:[a-z]+:)/.test(line)
}

/** A line of pictures and links to them alone (a row of badges), with nothing else to read. */
function onlyPictures(line: string): boolean {
  const rest = line
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '')
    .replace(/\[!\[[^\]]*\]\[[^\]]*\]\]\[[^\]]*\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\[[^\]]*\]/g, '')
    .replace(/<img\b[^>]*>/gi, '')
  return rest.trim() === ''
}

/** Markdown and HTML read as the words they show: a link as its text, a mark or a tag gone. */
function inWords(text: string): string {
  return oneLine(
    text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'"),
  )
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** At most {@link READ_DESCRIPTION_MAX} characters: cut after the last whole sentence that fits, else at a word, with "…". */
export function shortened(text: string): string {
  if (text.length <= READ_DESCRIPTION_MAX) return text
  const head = text.slice(0, READ_DESCRIPTION_MAX)
  const sentence = /^.*[.!?](?=\s)/s.exec(head)?.[0]
  if (sentence && sentence.length >= READ_DESCRIPTION_MAX / 3) return sentence
  const word = head.slice(0, head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : READ_DESCRIPTION_MAX - 1)
  return `${word.replace(/[\s,;:.-]+$/, '')}…`
}
