import type { GhRunner } from '@openagt/github'

// What GitHub lists as changed since a time, which says what the inbox must have (#3044): the read of the open threads has the
// newest of them and the last comments of each, and what it leaves out was read by nobody.

type Node = Record<string, unknown>

/** The most pages of a hundred one list is read at once: a longer one goes on from there at the next look. */
const PAGES = 10

/** How far before the last look a list starts: GitHub lists an issue or a pull request that changed seconds later than its comments. */
const SLACK_MS = 2 * 60_000

/** A thread by its address, and what kind it is. */
export interface Place {
  kind: 'issue' | 'pull request' | 'discussion'
  number: number
  url: string
}

/** The thread an address on GitHub is of, or is in. */
export function placeOf(url: string): Place | undefined {
  const found = /^(.*\/(issues|pull|discussions)\/(\d+))(?![\d])/.exec(url)
  if (found === null) return undefined
  return { kind: found[2] === 'pull' ? 'pull request' : found[2] === 'issues' ? 'issue' : 'discussion', number: Number(found[3]), url: found[1]! }
}

/** What the lists have: the threads that changed, and each comment, by GitHub's id, with its thread; and from when the next look asks. */
export interface Listed {
  threads: Place[]
  comments: { id: string; on: Place }[]
  to: number
}

/** The issues, pull requests, comments and line comments of the repository the folder `repo` is in that changed since `since`. Discussions are in no list of REST's. */
export async function listedSince(gh: GhRunner, repo: string, since: number, now: number): Promise<Listed> {
  let to = now - SLACK_MS
  const list = async (path: string): Promise<{ id: string; on: Place }[]> => {
    const all: Node[] = []
    for (let page = 1; ; page++) {
      const got = JSON.parse(await gh(['api', `repos/{owner}/{repo}/${path}sort=updated&direction=asc&since=${new Date(since).toISOString()}&per_page=100&page=${page}`], repo)) as Node[]
      all.push(...got)
      if (got.length < 100) break
      if (page < PAGES) continue
      to = Math.min(to, Date.parse(String(got.at(-1)!['updated_at'])))
      break
    }
    return all.flatMap(node => {
      const on = placeOf(String(node['html_url']))
      return on !== undefined ? [{ id: String(node['node_id']), on }] : []
    })
  }
  const [threads, comments, lines] = await Promise.all([list('issues?state=all&'), list('issues/comments?'), list('pulls/comments?')])
  return { threads: threads.map(one => one.on), comments: [...comments, ...lines], to: Math.max(since, to) }
}

/** Every id in what GitHub answered, however deep: the words a read has. */
export function idsIn(answered: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(answered)) for (const one of answered) idsIn(one, found)
  else if (typeof answered === 'object' && answered !== null) {
    for (const [key, value] of Object.entries(answered)) {
      if (key === 'id' && typeof value === 'string') found.add(value)
      else idsIn(value, found)
    }
  }
  return found
}
