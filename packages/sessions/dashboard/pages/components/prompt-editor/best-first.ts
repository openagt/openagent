/**
 * How well `text` answers what was typed (`query`, in lower case): it is called that, its last part
 * starts with it, a word of its last part does, its last part has it, or only the folders before it
 * do; 0 when it has it nowhere. A file's last part is its name, called the same with or without its
 * ending (`jump` is `jump.ts`); a name with no `/` in it is its own last part.
 */
function matchOf(text: string, query: string): number {
  const name = text.slice(text.lastIndexOf('/') + 1)
  const lower = name.toLowerCase()
  const at = lower.indexOf(query)
  if (at < 0) return text.toLowerCase().includes(query) ? 1 : 0
  if (lower === query || lower.replace(/\.[^.]+$/, '') === query) return 5
  if (at === 0) return 4
  const before = name[at - 1]!
  return !/[\p{L}\p{N}]/u.test(before) || (/\p{Lu}/u.test(name[at]!) && /\p{Ll}/u.test(before)) ? 3 : 2
}

/**
 * Those of `all` that have what was typed, the best first: Enter picks the first, so it has to be
 * the one meant. `#jump` listed `smoke-jump.test.ts` and `JumpDetails.tsx` over `jump.ts`, and
 * `/re` a command that only has it over `/reply`. Of two as good, the shorter first where
 * `shorterFirst` (a file nearer the top), else in the order they were in.
 */
export function bestFirst<T>(all: readonly T[], query: string, textOf: (one: T) => string, { shorterFirst = false } = {}): T[] {
  if (query === '') return [...all]
  return all
    .flatMap(one => {
      const text = textOf(one)
      const match = matchOf(text, query)
      return match > 0 ? [{ one, match, length: text.length }] : []
    })
    .sort((a, b) => b.match - a.match || (shorterFirst ? a.length - b.length : 0))
    .map(({ one }) => one)
}
