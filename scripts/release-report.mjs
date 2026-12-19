// Says on GitHub when the release to npm fails (#2779): a failed release opens the issue "Release to
// npm fails", since nobody reads the Actions log until npm is visibly behind. The last steps of
// `.github/workflows/release.yml` run it:
//
//   node scripts/release-report.mjs failed <run url>     opens the issue, or updates the open one
//   node scripts/release-report.mjs released [version]   closes the issue, when one is open
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { errorFile } from './release.mjs'

const TITLE = 'Release to npm fails'
/** In the issue's body, not shown: how the next runs find it. */
const MARK = '<!-- release-failure -->'
/** GitHub takes 65,536 characters in an issue. */
const MAX_MESSAGE = 10_000

/** `message` as the issue quotes it. */
const quoted = message => `\`\`\`\`\n${message.trim().slice(0, MAX_MESSAGE)}\n\`\`\`\``

/** The issue's body, for a release that failed with `message` in the run at `runUrl`. */
export function issueBody({ message, runUrl }) {
  return `The release to npm fails, so npm may lack the newest commits of main:

${quoted(message)}

Latest failed run: ${runUrl}

Each run that fails updates this issue, and the next release that passes closes it. How releases work: [Releasing](https://github.com/openagt/openagent/blob/main/packages/dashboard/README.md#releasing).

${MARK}
`
}

/** The release's issue among `issues` (`{ number, body }`), `undefined` when none is open. */
export const findIssue = issues => issues.find(issue => issue.body.includes(MARK))

/**
 * What a failed release writes: the issue's new `body`, and the `comment` to add to it, `null` when
 * there is no `open` issue yet or when it says this `message` already: releases can fail the same way
 * many times a day.
 */
export function failureReport({ open, message, runUrl }) {
  const known = !open || open.body.replaceAll('\r\n', '\n').includes(quoted(message))
  return {
    body: issueBody({ message, runUrl }),
    comment: known ? null : `The release now fails for another reason:\n\n${quoted(message)}\n\nRun: ${runUrl}`,
  }
}

/** The comment that closes the issue, once a release passed: it published `version`, or nothing when that is empty. */
export const releasedComment = version => (version ? `Released v${version}.` : 'Nothing to release; the release passes again.')

function main([outcome, value]) {
  const gh = (args, input) => execFileSync('gh', ['issue', ...args, '--repo', process.env.GITHUB_REPOSITORY], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] })
  // Only the workflow's own issues: anyone can open one with the same title or mark.
  // Its author's login on GitHub, not the `app/github-actions` gh prints, which finds nothing.
  const open = findIssue(JSON.parse(gh(['list', '--state', 'open', '--author', 'github-actions[bot]', '--limit', '100', '--json', 'number,body'])))

  if (outcome === 'released') {
    if (open) gh(['close', String(open.number), '--comment', releasedComment(value)])
  } else if (outcome === 'failed') {
    const file = errorFile(process.env)
    const message = file && existsSync(file) ? readFileSync(file, 'utf8') : "A step other than the release script's failed: the run's log says which and why."
    const { body, comment } = failureReport({ open, message, runUrl: value })
    if (!open) return console.log(gh(['create', '--title', TITLE, '--body-file', '-'], body).trim())
    gh(['edit', String(open.number), '--body-file', '-'], body)
    if (comment) gh(['comment', String(open.number), '--body-file', '-'], comment)
  } else throw new Error(`Not an outcome of a release: ${outcome}`)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
