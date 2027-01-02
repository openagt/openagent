// The front matter of a Markdown file, the lines between two `---` at its top, read as far as an agent
// provider's own files need it: one key's words, or its list of words. It is YAML, of which this reads what
// people write there (words, quoted or not, over several lines or as a block; a list, on one line or one
// item a line), so that the package needs no YAML parser. A value of any other kind reads as none.

/** What the front matter of `text` says of `key`: its words, or each item of its list; undefined where it says nothing of it. */
export function frontMatterValue(text: string, key: string): string | string[] | undefined {
  const lines = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]?.split(/\r?\n/) ?? []
  const start = lines.findIndex(line => line === `${key}:` || line.startsWith(`${key}: `))
  if (start === -1) return undefined
  const first = lines[start]!.slice(key.length + 1).trim()
  // What belongs to the key: the lines indented under it, and a list's items, which need no indent.
  const after = lines.slice(start + 1)
  const end = after.findIndex(line => line.trim() !== '' && !/^(\s|-(\s|$))/.test(line))
  const under = end === -1 ? after : after.slice(0, end)

  const block = /^([|>])[+-]?\d?[+-]?(\s+#.*)?$/.exec(first)
  if (block) return blockWords(under, block[1] === '>')
  const all = [first, ...under.map(line => line.trim())].filter(line => !line.startsWith('#'))
  const said = all.filter(line => line !== '')
  if (said[0]?.startsWith('[')) return flowItems(said.join(' '))
  if (said[0] === '-' || said[0]?.startsWith('- ')) return said.every(line => line.startsWith('- ')) ? said.flatMap(line => words(line.slice(2).trim()) ?? []) : undefined
  return words(fold(all.join('\n').trim()))
}

/** A block's words: its lines less their common indent, as they are (`|`), or as one text (`>`). */
function blockWords(lines: readonly string[], folded: boolean): string {
  const indent = Math.min(...lines.filter(line => line.trim() !== '').map(line => /^\s*/.exec(line)![0].length))
  const whole = lines.map(line => line.slice(indent).trimEnd()).join('\n').trimEnd()
  return folded ? fold(whole) : whole
}

/** Lines as one text: a line goes on with the one before it, and an empty line is a line break. */
function fold(lines: string): string {
  return lines.replace(/(?<=\S)\n(?=\S)/g, ' ').replace(/\n(\n+)/g, '$1')
}

/** The items of a list on one line: `["db/**", '*.sql', src]`; undefined for one that holds more than words. */
function flowItems(list: string): string[] | undefined {
  const inside = /^\[(.*)\](\s+#.*)?$/.exec(list)?.[1]
  if (inside === undefined) return undefined
  const items = [...inside.matchAll(/\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]*)\s*(?:,|$)/g)].map(match => match[1]!.trim()).filter(item => item !== '')
  const read = items.map(words)
  return read.every(item => item !== undefined) ? read : undefined
}

/** The words of a value, out of their quotes and less a comment after them; undefined for none, and for what is no words. */
function words(value: string): string | undefined {
  const quoted = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(\s+#.*)?$/.exec(value)?.[1]
  if (quoted?.startsWith("'")) return quoted.slice(1, -1).replaceAll("''", "'")
  if (quoted !== undefined) {
    try {
      return JSON.parse(quoted.replaceAll('\n', '\\n')) as string
    } catch {
      return undefined
    }
  }
  if (/^["'[\]{}&*!|>%@`]/.test(value)) return undefined
  const plain = value.replace(/(^|\s+)#.*$/, '')
  return plain !== '' ? plain : undefined
}
