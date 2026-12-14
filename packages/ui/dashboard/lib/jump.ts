// What the jump (JumpPalette) lists for what is typed into it: its groups in their order, each place
// in the first group that has it, what matches best first. Typed into, every candidate is scored
// on each key, so it has to stay a plain pass over plain strings: a thousand runs are ranked in
// the frame of the key. A place can have a short key of its own (`0` the newest session, `v` the
// project vike, #2628; `vr` vike-react, the letters on its mark, #2689): typed whole, it is the first
// row, its group first, the search's under it. A project's mark letters, as the rail shows them, are a
// key of it too where its row shows another (`tp` for telefunc-playground, whose key is `t`, #2782).

import { projectInitials } from '@openagt/hooks'

/** A place the jump goes to: a run, a page, a project or a repo. */
export interface JumpRow {
  /** One per place: a run's project and id, a page's segment, a project's id. */
  key: string
  name: string
  /** What else it is found by: a run's branch, its pull request's number. */
  also?: readonly string[]
  /** Its short key, shown on its row: typed whole, it is the first row. One place has it. */
  hotkey?: string
  /** Another short key of it, not shown, that does as {@link hotkey} does: the letters on a project's mark. One place has it. */
  markKey?: string
}

export interface JumpCandidates<R extends JumpRow> {
  label: string
  rows: readonly R[]
  /** Rows read after what is typed now was typed: listed under the group's own, never among them. */
  later?: readonly R[]
  /** How many rows it shows at most; the rest are counted. */
  limit: number
  /** Listed only for something typed. */
  typedOnly?: boolean
}

export interface JumpGroup<R extends JumpRow> {
  label: string
  items: R[]
  /** How many more match than are shown. */
  more: number
}

/** Where `word` starts in `text`: at its start 3, at a word's 2, inside a word 1, nowhere 0. */
function found(text: string, word: string): number {
  const at = text.toLowerCase().indexOf(word)
  if (at < 0) return 0
  return at === 0 ? 3 : /[^\p{L}\p{N}]/u.test(text[at - 1]!) ? 2 : 1
}

/** How well a row matches the typed words, 0 when a word is in none of its texts: its name counts twice what else finds it. */
export function matchScore(row: JumpRow, words: readonly string[]): number {
  let score = 0
  for (const word of words) {
    const best = Math.max(2 * found(row.name, word), ...(row.also ?? []).map(text => found(text, word)))
    if (best === 0) return 0
    score += best
  }
  return score
}

/** The rows that match, best first; a tie keeps the rows' own order. */
function ranked<R extends JumpRow>(rows: readonly R[], words: readonly string[]): R[] {
  if (words.length === 0) return [...rows]
  return rows
    .map((row, at) => ({ row, at, score: matchScore(row, words) }))
    .filter(scored => scored.score > 0)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .map(scored => scored.row)
}

/**
 * The groups the jump shows for `query`, in the order given, empty ones left out; the row whose
 * short key is typed first, in its group, first.
 */
export function jumpGroups<R extends JumpRow>(candidates: readonly JumpCandidates<R>[], query: string): JumpGroup<R>[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const typed = words.join(' ')
  const placed = new Set<string>()
  const groups: JumpGroup<R>[] = []
  let keyed: JumpGroup<R> | undefined
  for (const { label, rows, later = [], limit, typedOnly } of candidates) {
    const own = (list: readonly R[]) => list.filter(row => !placed.has(row.key) && placed.add(row.key))
    const mine = own(rows)
    const read = own(later)
    if (typedOnly && words.length === 0) continue
    const hit = typed === '' ? undefined : [...mine, ...read].find(row => row.hotkey === typed || row.markKey === typed)
    const matched = [...(hit ? [hit] : []), ...[...ranked(mine, words), ...ranked(read, words)].filter(row => row !== hit)]
    if (matched.length === 0) continue
    const group = { label, items: matched.slice(0, limit), more: Math.max(0, matched.length - limit) }
    if (hit) keyed = group
    groups.push(group)
  }
  return keyed ? [keyed, ...groups.filter(group => group !== keyed)] : groups
}

/**
 * Each project's short keys, by id, in lower case. The one its row shows: the first of its name's first
 * letter, the letters on its mark (`vr` for vike-react), then each longer start of its name, that no
 * project added before it has; given out oldest first, so a project added never changes another's. Then
 * the letters on its mark, where they are not that one (`tp` for telefunc-playground, whose key is `t`),
 * as a key it does not show, where no project shows them, nor an older one has them on its mark. A key is
 * never all digits, which are the recent sessions' (`0`, `1`…), nor ends in a space; a project with
 * every one taken has none.
 */
export function projectHotkeys(projects: readonly { id: string; name: string; addedAt: string }[]): Map<string, Pick<JumpRow, 'hotkey' | 'markKey'>> {
  const keys = new Map<string, Pick<JumpRow, 'hotkey' | 'markKey'>>()
  const taken = new Set<string>()
  const free = (key: string) => key !== '' && !/^\d+$/.test(key) && !/\s$/.test(key) && !taken.has(key)
  const oldestFirst = [...projects].sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id))
  const marks = new Map(oldestFirst.map(project => [project.id, projectInitials(project.name).toLowerCase()]))
  for (const project of oldestFirst) {
    const name = project.name.trim().toLowerCase()
    const starts = Array.from({ length: name.length }, (_, end) => name.slice(0, end + 1))
    const hotkey = [...starts.slice(0, 1), marks.get(project.id)!, ...starts.slice(1)].find(free)
    if (hotkey === undefined) continue
    keys.set(project.id, { hotkey })
    taken.add(hotkey)
  }
  for (const project of oldestFirst) {
    const markKey = marks.get(project.id)!
    if (!free(markKey)) continue
    keys.set(project.id, { ...keys.get(project.id), markKey })
    taken.add(markKey)
  }
  return keys
}

/** A name cut into what the typed words found in it and the rest, in order: each word's first place, the places never overlapping. */
export function foundParts(name: string, query: string): { text: string; found: boolean }[] {
  const lower = name.toLowerCase()
  const spans: [number, number][] = []
  for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    let at = lower.indexOf(word)
    while (at >= 0 && spans.some(([from, to]) => at < to && at + word.length > from)) at = lower.indexOf(word, at + 1)
    if (at >= 0) spans.push([at, at + word.length])
  }
  spans.sort((a, b) => a[0] - b[0])
  const parts: { text: string; found: boolean }[] = []
  let from = 0
  for (const [start, end] of spans) {
    if (start > from) parts.push({ text: name.slice(from, start), found: false })
    parts.push({ text: name.slice(start, end), found: true })
    from = end
  }
  if (from < name.length) parts.push({ text: name.slice(from), found: false })
  return parts
}
