/**
 * A ticket's file as the fields a person writes by hand: its priority, topics and what it waits on
 * (three of the lines above its title), its title and its text. The other lines above the title —
 * `Issue:`, `PR:` — are kept as they are: a page that edits a ticket never loses one.
 */
export interface TicketFields {
  /** `0`–`10`, or empty for none. */
  priority: string
  topics: string[]
  /** What the ticket waits on before anyone can work it, or empty for nothing: only a person ends a wait. */
  waiting: string
  title: string
  /** Everything under the title, as markdown. */
  body: string
  /** The lines above the title this page does not edit, in their order. */
  kept: string[]
}

const PRIORITY = /^Priority:\s*(.*)$/i
const TOPICS = /^Topics:\s*(.*)$/i
const WAITING = /^Waiting:\s*(.*)$/i

/** Read a ticket's file into its fields. A file with no `# ` title reads with an empty one and its whole text as the body. */
export function readTicketFile(content: string): TicketFields {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const at = lines.findIndex(line => line.startsWith('# '))
  const head = at < 0 ? [] : lines.slice(0, at).filter(line => line.trim() !== '')
  // The first line naming a field gives its value, as the ticket list reads it; a later one is dropped.
  const first = (field: RegExp) => head.map(line => field.exec(line)?.[1]?.trim()).find(value => value !== undefined)
  return {
    priority: first(PRIORITY) ?? '',
    topics: topicsIn(first(TOPICS) ?? ''),
    waiting: first(WAITING) ?? '',
    title: at < 0 ? '' : lines[at]!.slice(2).trim(),
    body: (at < 0 ? lines : lines.slice(at + 1)).join('\n').trim(),
    kept: head.filter(line => ![PRIORITY, TOPICS, WAITING].some(field => field.test(line))),
  }
}

/** The file for `fields`: the lines above the title (priority, topics and the wait first, when set), the title, the text. */
export function writeTicketFile(fields: TicketFields): string {
  const head = [
    ...(fields.priority.trim() ? [`Priority: ${fields.priority.trim()}`] : []),
    ...(fields.topics.length > 0 ? [`Topics: [${fields.topics.join(', ')}]`] : []),
    ...(fields.waiting.trim() ? [`Waiting: ${fields.waiting.trim()}`] : []),
    ...fields.kept,
  ]
  const body = fields.body.trim()
  return `${head.length > 0 ? `${head.join('\n')}\n\n` : ''}# ${fields.title.trim()}\n${body ? `\n${body}\n` : ''}`
}

/** Topics as typed: separated by commas, brackets optional, blanks dropped, each lowercased once. */
export function topicsIn(text: string): string[] {
  return [...new Set(text.replace(/^\s*\[|\]\s*$/g, '').split(',').map(topic => topic.trim().toLowerCase()).filter(Boolean))]
}

/**
 * The filename for a new ticket titled `title` on `day` (yyyy-mm-dd): `<day>_<slug>.md`, the slug
 * the title in kebab case; a name `taken` already gets `-2`, `-3`… so a new ticket never
 * overwrites one.
 */
export function newTicketFile(title: string, day: string, taken: ReadonlySet<string>): string {
  const slug =
    title
      .toLowerCase()
      .normalize('NFKD')
      // A letter without its accent, which NFKD parted from it: `resume`, not `re-sume`.
      .replace(/\p{M}+/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'ticket'
  for (let n = 1; ; n++) {
    const file = `${day}_${slug}${n === 1 ? '' : `-${n}`}.md`
    if (!taken.has(file)) return file
  }
}
