import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { sameLogin } from '@openagt/hooks'
import type { GhRunner } from './gh.js'
import { opensWithByline } from './comment.js'
import { noteOpened, openedNoteBeside, readOpened, repositoryOf } from './opened.js'

/**
 * The pull requests a run's agent opened with `gh pr create`, not `github open`, signed when its
 * turn ends (#3035): their text has no line that says what wrote it and links the session, and
 * nothing notes them beside the log. The log says which they are: the agent names a request's
 * address right after it opened it, and GitHub says who opened it, and when.
 */

/** The lines of a run's log that are its agent's: what it wrote, what it called, and what the call gave back. */
export const AGENTS_LINES: ReadonlySet<unknown> = new Set(['said', 'action', 'output'])

/** How long after a thread was opened the log of the run that opened it names it at the latest: its agent reads the address back at once, within 8 seconds in every log measured (#3035). */
export const NAMED_WITHIN_MS = 60_000

/** How far GitHub's clock and this machine's may differ for a request to be the call's: little, or one another session opened just before would be too. */
const CLOCKS_MS = 10_000

const CREATES = /(?:^|[\s;&|(])gh\s+pr\s+(?:create|new)\b/

const REQUEST = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g

/** When a call ran, and when the agent then named a request: the call opened it only if it was opened in between. */
interface Between {
  from: number
  to: number
}

type Line = Record<string, unknown>

/** The requests a log's text names right after a `gh pr create` of its agent, by their addresses. */
export function namedAfterCreate(log: string): Map<string, Between[]> {
  const named = new Map<string, Between[]>()
  // Most logs have none: not one line of theirs is parsed.
  if (!/gh\s+pr\s+(?:create|new)/.test(log)) return named
  const lines = log.split('\n').map(parsed).filter(line => AGENTS_LINES.has(line['kind']))
  for (const [at, call] of lines.entries()) {
    if (call['kind'] !== 'action' || ![call['whole'], call['detail']].some(said => typeof said === 'string' && CREATES.test(said))) continue
    const from = timeOf(call)
    const answer = lines.find(line => line['kind'] === 'output' && line['id'] === call['id'])
    const until = timeOf(answer ?? call) + NAMED_WITHIN_MS
    const after = lines.slice(at + 1).filter(line => timeOf(line) <= until)
    for (const line of after) for (const [url] of JSON.stringify(line).matchAll(REQUEST)) named.set(url, [...(named.get(url) ?? []), { from, to: timeOf(line) }])
  }
  return named
}

const timeOf = (line: Line): number => Date.parse(String(line['at']))

/** A log's line; empty for one that does not parse. */
function parsed(line: string): Line {
  try {
    return (JSON.parse(line) ?? {}) as Line
  } catch {
    return {}
  }
}

/** A pull request as GitHub has it: who opened it, when, and its text. */
interface Read {
  login: string
  createdAt: string
  state: string
  body: string
  branch: string
}

/**
 * Sign the requests the agent of the log at `diary` opened with `gh pr create` as `account`: note
 * each beside the log, as `github open` does, and write the text of each one still open anew as
 * `sign` makes it, unless it opens with the line already. Asked at each turn's end: an agent that
 * writes its request's text anew from a file of its own drops the line. One GitHub cannot answer
 * for is left for the next turn's end.
 */
export async function signRequests(diary: string, account: string, cwd: string, gh: GhRunner, sign: (body: string) => Promise<string>): Promise<void> {
  const note = openedNoteBeside(diary)
  const named = namedAfterCreate(await readFile(diary, 'utf8').catch(() => ''))
  if (note === undefined || named.size === 0) return
  const run = basename(diary, '.jsonl')
  const noted = new Set((await readOpened(note)).map(pr => pr.url))
  for (const [url, calls] of named) {
    const number = Number(url.split('/').at(-1))
    const at = `repos/${repositoryOf(url)!.slug}/pulls/${number}`
    try {
      const read = JSON.parse(await gh(['api', at, '--jq', '{login: .user.login, createdAt: .created_at, state, body: (.body // ""), branch: .head.ref}'], cwd)) as Read
      const opened = Date.parse(read.createdAt)
      if (!sameLogin(read.login, account) || !calls.some(({ from, to }) => opened >= from - CLOCKS_MS && opened <= to + CLOCKS_MS)) continue
      const signed = opensWithByline(read.body)
      // Another session's, opened with `github open` in the same moment.
      if (signed && !read.body.split('\n')[0]!.includes(run)) continue
      if (!noted.has(url)) await noteOpened(note, { number, url }, read.branch)
      if (read.state === 'open' && !signed) await gh(['api', '-X', 'PATCH', at, '-f', `body=${await sign(read.body)}`, '--silent'], cwd)
    } catch {
      // Not read, or not written: the next turn's end asks again.
    }
  }
}
