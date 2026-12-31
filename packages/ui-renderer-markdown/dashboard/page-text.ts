// What the source of a page in Markdown holds that is no text of it: its comments, and the addresses of its links given
// apart from them. Taken out, and put where they belong, before the page is drawn line by line.

/** The marks a line opens a fenced block with; undefined for any other line. */
const opensFence = (line: string): string | undefined => /^\s*(`{3,}(?!.*`)|~{3,})/.exec(line)?.[1]

/** Whether a line closes the block `marks` opened: as many of the same at least, alone on the line. */
const closesFence = (line: string, marks: string): boolean => line.trim().length >= marks.length && line.trim() === marks[0]!.repeat(line.trim().length)

/** `text` with each line that is no code of a fenced block given to `change`: another line, or none. */
function outsideCode(text: string, change: (line: string) => string | undefined): string {
  let marks: string | undefined
  const kept: string[] = []
  for (const line of text.split('\n')) {
    if (marks !== undefined) {
      if (closesFence(line, marks)) marks = undefined
      kept.push(line)
      continue
    }
    marks = opensFence(line)
    const changed = marks === undefined ? change(line) : line
    if (changed !== undefined) kept.push(changed)
  }
  return kept.join('\n')
}

/** Code in a sentence, or a comment's start. */
const CODE_OR_COMMENT = /(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)|<!--/g

/** The text without its comments (`<!-- toc -->`), which a page never shows; one never closed goes on to its end, as in HTML. */
function withoutComments(text: string): string {
  let inside = false
  return outsideCode(text, line => {
    if (!inside && !line.includes('<!--')) return line
    let kept = ''
    let rest = line
    while (rest !== '') {
      if (inside) {
        const end = rest.indexOf('-->')
        if (end < 0) break
        inside = false
        rest = rest.slice(end + 3)
        continue
      }
      const start = [...rest.matchAll(CODE_OR_COMMENT)].find(found => found[0] === '<!--')
      if (!start) {
        kept += rest
        break
      }
      kept += rest.slice(0, start.index)
      inside = true
      rest = rest.slice(start.index + 4)
    }
    // A line that held nothing but a comment is no line: a blank one would part what is above it from what is under.
    return kept.trim() === '' && line.trim() !== '' ? undefined : kept
  })
}

/** An address given apart from the links that go there: `[docs]: https://a.b/c "Title"`. A footnote's text (`[^1]: …`) is none. */
const DEFINITION = /^ {0,3}\[([^\]^][^\]]*)\]:\s*<?([^\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/

/** How a link names its address: whatever its case and its spaces. */
const nameOf = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase()

/** An image by its address's name, `![alt][name]`, `![name][]` or `![name]`; code in the text is passed over. */
const IMAGE = /(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)|(?<!\\)!\[([^\]]*)\](?:\[([^\]]*)\])?(?!\()/g
/** A link so, whose words may hold code or an image: `[the `docs`][site]`, `[![npm](…)][npm]`, `[site]`. */
const LINK = /(?<![\\!\]])\[((?:`[^`]*`|!\[[^\]]*\]\([^\s)]+\)|[^\[\]`])+)\](?:\[([^\]]*)\])?(?!\()|(?<!`)(`+)(?!`)[^]*?(?<!`)\3(?!`)/g

/** The text with each link that names its address (`[docs][site]`) holding it, as one written whole does (`[docs](https://a.b)`), and without the lines that gave them. */
function withAddresses(text: string): string {
  const addresses = new Map<string, string>()
  const rest = outsideCode(text, line => {
    const [, name, address] = DEFINITION.exec(line) ?? []
    if (name === undefined || address === undefined) return line
    if (!addresses.has(nameOf(name))) addresses.set(nameOf(name), address)
    return undefined
  })
  if (addresses.size === 0) return text
  const addressOf = (name: string | undefined, label: string) => addresses.get(nameOf(name || label))
  return outsideCode(rest, line =>
    line
      .replace(IMAGE, (whole, code: string | undefined, alt: string | undefined, name: string | undefined) => {
        const address = code === undefined && alt !== undefined ? addressOf(name, alt) : undefined
        return address === undefined ? whole : `![${alt}](${address})`
      })
      .replace(LINK, (whole, label: string | undefined, name: string | undefined) => {
        const address = label !== undefined ? addressOf(name, label) : undefined
        return address === undefined ? whole : `[${label}](${address})`
      }),
  )
}

/** The lines a page opens with that say what it is (`name: deploy` between two `---`), as a block of YAML: read as text, the second `---` made a heading of them. */
const withFrontMatter = (text: string): string => text.replace(/^---[ \t]*\n(?=[\w-]+:)([^]*?\n)---[ \t]*(?=\n|$)/, '~~~~yaml\n$1~~~~')

/** A page's text as it is drawn: without its comments, each link with its address. */
export const pageText = (text: string): string => withAddresses(withoutComments(withFrontMatter(text)))
