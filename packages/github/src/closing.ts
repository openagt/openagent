/**
 * GitHub's closing words: a keyword and, right after it, an issue, as in `Closes #12`. GitHub
 * closes that issue when the pull request merges, whatever the sentence around them says: "this
 * does not close #2861" closed #2861 (#2892), as it did #2671, #2787 and #2797 before. So a pull
 * request closes only what a line of its own says, and the same words in a sentence are written so
 * that GitHub reads none.
 */

/** A keyword, the gap GitHub allows after it, then an issue: `#12`, `owner/repo#12`, or its address. */
const CLOSING = String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?:\s*:\s*|\s+)(?=#\d|[\w.-]+\/[\w.-]+#\d|https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/\d)`
const ISSUE = String.raw`(?:(?:[\w.-]+\/[\w.-]+)?#\d+|https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/\d+)`

/** A line that closes issues and says nothing else: `Closes #12`, `- Fixes #12, closes #13.` */
const CLOSING_LINE = new RegExp(String.raw`^\s*(?:[-*]\s+)?${CLOSING}${ISSUE}(?:(?:\s*,\s*|\s+)(?:and\s+)?${CLOSING}${ISSUE})*\.?\s*$`, 'i')

/** An issue closing words name: its number, and its repository where they say it. */
export interface ClosedIssue {
  repo?: string
  number: number
}

/** The issues the closing words in `text` name, as GitHub reads them. */
export function closedIssues(text: string): ClosedIssue[] {
  return [...text.matchAll(new RegExp(`${CLOSING}(${ISSUE})`, 'gi'))].map(([, issue]) => {
    const [, repo, number] = /^(?:https:\/\/github\.com\/)?([^/\s]+\/[^/\s#]+)?(?:#|\/issues\/)(\d+)$/i.exec(issue!)!
    return { ...(repo !== undefined ? { repo } : {}), number: Number(number) }
  })
}

/** Whether the line of `text` that `at` is on only closes issues. Begun with a capital: a wrapped sentence may break right before its "close #12." */
function closesOnItsLine(text: string, at: number): boolean {
  const end = text.indexOf('\n', at)
  const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, end === -1 ? undefined : end)
  return /^\s*(?:[-*]\s+)?[A-Z]/.test(line) && CLOSING_LINE.test(line)
}

/**
 * `text` closing only the issues a line of its own closes: anywhere else, "close #12" becomes
 * "close issue #12", which GitHub does not read as closing while the issue stays a link. Code is
 * left as it is: GitHub reads no closing words there. With the words changed, as they were.
 */
export function closingOnlyOnOwnLines(text: string): { text: string; changed: string[] } {
  const changed: string[] = []
  const written = text.replace(new RegExp(String.raw`\`\`\`[\s\S]*?\`\`\`|\`[^\`\n]+\`|(${CLOSING})(${ISSUE})`, 'gi'), (all: string, keyword: string | undefined, issue: string | undefined, at: number) => {
    if (keyword === undefined || closesOnItsLine(text, at)) return all
    changed.push(all.replace(/\s+/g, ' '))
    return `${keyword}issue ${issue}`
  })
  return { text: written, changed }
}
