import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { OPENAGENT_DIR, type CopyPullRequest } from '@openagt/hooks'

/**
 * The pull requests a run's agent opened with `github open`, noted beside the run's log as it opens
 * each (#2664): a request opened from a clone the agent made outside its session (`/tmp/vike-react`)
 * is in no folder OpenAgent reads a run's requests from, and the clone is often gone by the time the
 * turn ends. The note outlives it: the run's record takes the requests from it when the turn ends,
 * and its page shows them while the agent still works. One JSON line per request, appended, so two
 * opens at once never lose one.
 */

/** The note's ending, in place of the log's `.jsonl`: `<id>.github-opened.jsonl`, beside `<id>.jsonl`. */
const NOTE_ENDING = '.github-opened.jsonl'

/** The note beside the log at `diary` (`AGENT_DIARY`); none for a path that is no run's log. */
export function openedNoteBeside(diary: string): string | undefined {
  return diary.endsWith('.jsonl') ? `${diary.slice(0, -'.jsonl'.length)}${NOTE_ENDING}` : undefined
}

/** The live log of run `id` whose checkout is `checkout`. */
export function diaryIn(checkout: string, id: string): string {
  return join(checkout, OPENAGENT_DIR, `${id}.jsonl`)
}

/** The note of run `id` whose checkout is `checkout`: beside its live log, in the checkout's `.openagent`. */
export function openedNoteIn(checkout: string, id: string): string {
  return join(checkout, OPENAGENT_DIR, `${id}${NOTE_ENDING}`)
}

/** A request's repository on GitHub, from its address: `owner/name`, and the name alone, which the run's record keeps it under. */
export function repositoryOf(url: string): { slug: string; name: string } | undefined {
  const match = url.match(/^https:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/\d+(?:$|[/?#])/)
  return match ? { slug: `${match[1]}/${match[2]}`, name: match[2]! } : undefined
}

/** Note a request the run opened: its repository's name, its number, its address, and the branch it is from. */
export async function noteOpened(note: string, request: { number: number; url: string }, branch: string): Promise<void> {
  const repo = repositoryOf(request.url)
  if (repo === undefined) return
  await appendFile(note, JSON.stringify({ repo: repo.name, number: request.number, url: request.url, branch }) + '\n')
}

/** The requests the note names, oldest first, each once; none for no note. A line that does not parse is skipped. */
export async function readOpened(note: string): Promise<CopyPullRequest[]> {
  const text = await readFile(note, 'utf8').catch(() => '')
  const read: CopyPullRequest[] = []
  for (const line of text.split('\n')) {
    const row = parsed(line)
    if (row && !read.some(pr => pr.url === row.url)) read.push(row)
  }
  return read
}

function parsed(line: string): CopyPullRequest | undefined {
  let row: Record<string, unknown>
  try {
    row = JSON.parse(line) as Record<string, unknown>
  } catch {
    return undefined
  }
  const { repo, number, url, branch } = row ?? {}
  if (typeof repo !== 'string' || typeof number !== 'number' || typeof url !== 'string') return undefined
  return { repo, number, url, ...(typeof branch === 'string' ? { branch } : {}) }
}

/** Whether a request's address is one of the repository whose page is `home` (`homeUrlFor`): the project's own, not another's. */
export function isRequestOf(url: string, home: string | undefined): boolean {
  return home !== undefined && url.toLowerCase().startsWith(`${home.toLowerCase().replace(/\/+$/, '')}/pull/`)
}
