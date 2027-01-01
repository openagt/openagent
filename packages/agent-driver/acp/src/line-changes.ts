import { lineCount } from '@openagt/agent-driver'

/** Past this many pairs of lines to compare, the changed part is counted whole: what it counts is for a row of the chat, not worth seconds. */
const MOST_PAIRS = 4_000_000

/**
 * How many lines an edit added and removed, from the file's text before and after it: ACP hands a
 * change as the two texts, never as a patch. The lines both ends share are set aside first, so a
 * small edit of a large file compares a few lines.
 */
export function lineChanges(before: string, after: string): { added: number; removed: number } {
  const lines = (whole: string): string[] => whole.split('\n').slice(0, lineCount(whole))
  const [a, b] = [lines(before), lines(after)]
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const [old, now] = [a.slice(start, a.length - end), b.slice(start, b.length - end)]
  const kept = old.length * now.length > MOST_PAIRS ? 0 : commonLines(old, now)
  return { added: now.length - kept, removed: old.length - kept }
}

/** The length of the longest common subsequence of two lists of lines. */
function commonLines(a: readonly string[], b: readonly string[]): number {
  let row = new Array<number>(b.length + 1).fill(0)
  for (const line of a) {
    const next = [0]
    for (let j = 0; j < b.length; j++) next.push(line === b[j] ? row[j]! + 1 : Math.max(row[j + 1]!, next[j]!))
    row = next
  }
  return row[b.length]!
}
