// What the jump (JumpPalette) lists for what is typed into it: its groups in their order, each place
// in the first group that has it, what matches best first. Typed into, every candidate is scored
// on each key, so it has to stay a plain pass over plain strings: a thousand sessions are ranked in
// the frame of the key. A place can have a short key of its own (`0` the newest session, `v` the
// project vike, #2628; `vr` vike-react, the letters on its mark, #2689): typed whole, it is the first
// row, its group first, the search's under it. A project's mark letters, as the rail shows them, are a
// key of it too where its row shows another (`tp` for telefunc-playground, whose key is `t`, #2782).
// A word typed with a slip of one letter finds a name it nearly spells (`skilhub` skillhub, #2863),
// under every row the words find as typed: in its group, and a group that only nearly finds goes after
// every group that finds as typed (`appea` was the session "app asks" over Settings' Appearance, #2878).
// An accent and the kind of an apostrophe do not count: `cafe` finds Café, and `don't` a name that has `don’t`.

import { projectInitials } from '@openagt/plugins/browser'

/** A place the jump goes to: a session, a page, a project or a repo. */
export interface JumpRow {
  /** One per place: a session's project and id, a page's segment, a project's id. */
  key: string
  name: string
  /** What else it is found by: a session's branch, its pull request's number. */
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

/**
 * `text` as it is looked for: in lower case, its Latin and Greek letters without their accents, each
 * apostrophe the keyboard's. As long as `text` is ({@link composed}), each letter in its own place,
 * so what is found in it is where it is in the name shown.
 */
function folded(text: string): string {
  const plain = text.replace(/[^\x00-\x7f]/g, letter => (/[‘’ʼ´]/.test(letter) ? "'" : /[\p{Script=Latin}\p{Script=Greek}]/u.test(letter) ? letter.normalize('NFD')[0]! : letter))
  return plain.toLowerCase()
}

/** `text` with each accent in its letter: macOS gives a folder's name with the two apart. */
const composed = (text: string): string => text.normalize('NFC')

/** Where `word` starts in `text`: at its start 3, at a word's 2, inside a word 1, nowhere 0. */
function found(text: string, word: string): number {
  const whole = composed(text)
  const at = folded(whole).indexOf(word)
  if (at < 0) return 0
  return at === 0 ? 3 : /[^\p{L}\p{N}]/u.test(whole[at - 1]!) ? 2 : 1
}

/** How long a word is found with a slip of one letter too: a shorter one would nearly be in most names. */
const NEAR_FROM = 5

/** Whether `text` from `from` to `to` is `word` but for one edit at most: a letter left out, added or changed, or two side by side swapped. */
function oneEdit(text: string, from: number, to: number, word: string): boolean {
  if (Math.abs(to - from - word.length) > 1) return false
  let start = 0
  while (from + start < to && start < word.length && text[from + start] === word[start]) start++
  let end = 0
  while (to - end > from + start && word.length - end > start && text[to - end - 1] === word[word.length - end - 1]) end++
  const left = to - from - start - end
  const right = word.length - start - end
  if (left <= 1 && right <= 1) return true
  return left === 2 && right === 2 && text[from + start] === word[start + 1] && text[from + start + 1] === word[start]
}

/** Where `word`, of {@link NEAR_FROM} letters or more, is in `text` but for one edit, the first place of its own length first. */
function nearly(text: string, word: string): [number, number] | undefined {
  if (word.length < NEAR_FROM) return undefined
  const lower = folded(composed(text))
  for (const length of [word.length, word.length - 1, word.length + 1]) {
    for (let at = 0; at + length <= lower.length; at++) if (oneEdit(lower, at, at + length, word)) return [at, at + length]
  }
  return undefined
}

/**
 * How well a row matches the typed words, none when a word is in none of its texts nor nearly in its
 * name: `score`, what the words found score, its name counting twice what else finds it; `near`, how
 * many words its name only nearly has.
 */
function match(row: JumpRow, words: readonly string[]): { score: number; near: number } | undefined {
  let score = 0
  let near = 0
  for (const word of words) {
    const best = Math.max(2 * found(row.name, word), ...(row.also ?? []).map(text => found(text, word)))
    if (best > 0) score += best
    else if (nearly(row.name, word)) near++
    else return undefined
  }
  return { score, near }
}

/** The rows that match, best first, each with how many words it only nearly has: fewer such words first, then the higher score; a tie keeps the rows' own order. */
function ranked<R extends JumpRow>(rows: readonly R[], words: readonly string[]): { row: R; near: number }[] {
  if (words.length === 0) return rows.map(row => ({ row, near: 0 }))
  return rows
    .flatMap((row, at) => {
      const matched = match(row, words)
      return matched ? [{ row, at, ...matched }] : []
    })
    .sort((a, b) => a.near - b.near || b.score - a.score || a.at - b.at)
}

/** The words of what is typed, as they are looked for ({@link folded}). */
const wordsOf = (query: string): string[] => folded(composed(query)).split(/\s+/).filter(Boolean)

/**
 * The groups the jump shows for `query`, in the order given, empty ones left out; the row whose
 * short key is typed first, in its group, first; a group whose rows only nearly have the words
 * after every group with a row that has them as typed.
 */
export function jumpGroups<R extends JumpRow>(candidates: readonly JumpCandidates<R>[], query: string): JumpGroup<R>[] {
  const words = wordsOf(query)
  const typed = query.toLowerCase().split(/\s+/).filter(Boolean).join(' ')
  const placed = new Set<string>()
  const groups: JumpGroup<R>[] = []
  const nearOnly = new Set<JumpGroup<R>>()
  let keyed: JumpGroup<R> | undefined
  for (const { label, rows, later = [], limit, typedOnly } of candidates) {
    const own = (list: readonly R[]) => list.filter(row => !placed.has(row.key) && placed.add(row.key))
    const mine = own(rows)
    const read = own(later)
    if (typedOnly && words.length === 0) continue
    const hit = typed === '' ? undefined : [...mine, ...read].find(row => row.hotkey === typed || row.markKey === typed)
    const scored = [...ranked(mine, words), ...ranked(read, words)]
    const matched = [...(hit ? [hit] : []), ...scored.map(({ row }) => row).filter(row => row !== hit)]
    if (matched.length === 0) continue
    const group = { label, items: matched.slice(0, limit), more: Math.max(0, matched.length - limit) }
    if (hit) keyed = group
    else if (scored.every(({ near }) => near > 0)) nearOnly.add(group)
    groups.push(group)
  }
  const rest = groups.filter(group => group !== keyed)
  return [...(keyed ? [keyed] : []), ...rest.filter(group => !nearOnly.has(group)), ...rest.filter(group => nearOnly.has(group))]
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

/**
 * A name cut into what the typed words found in it and the rest, in order: each word's first place, else
 * where it nearly is, the places never overlapping.
 */
export function foundParts(shown: string, query: string): { text: string; found: boolean }[] {
  const name = composed(shown)
  const lower = folded(name)
  const spans: [number, number][] = []
  const free = ([start, end]: [number, number]) => !spans.some(([from, to]) => start < to && end > from)
  for (const word of wordsOf(query)) {
    let at = lower.indexOf(word)
    while (at >= 0 && !free([at, at + word.length])) at = lower.indexOf(word, at + 1)
    const span: [number, number] | undefined = at >= 0 ? [at, at + word.length] : nearly(name, word)
    if (span && free(span)) spans.push(span)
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
