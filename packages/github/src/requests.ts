import { errorMessage, nodeGitRunner } from '@openagt/git'
import { nodeGhRunner, type GhRunner } from './gh.js'

/**
 * The project's pull requests, as one read (#1820): the ones of a branch, the open ones, the ones
 * merged since a time. One shape for every caller, OpenAgent's reads and the scheduler's
 * record alike, so nothing outside this package knows how GitHub spells a state.
 */

/** One pull request, as the command prints it. */
export interface Request {
  number: number
  url: string
  state: 'open' | 'merged' | 'closed'
  title: string
  draft: boolean
  /** The head branch's name. */
  branch: string
  /** The head commit's sha. */
  head: string
  /** The branch it goes into. */
  base?: string
  createdAt: string
  /** Who opened it, by GitHub login; none when gh did not say (an account since deleted). */
  author?: string
  mergedAt?: string
  /** The commit a merged request landed as on the base branch. */
  mergeCommit?: string
  /** GitHub will merge it by itself once its checks pass: auto-merge is on for it. */
  armed?: true
  /** The lines it adds and takes out, as GitHub counts its diff: its own `+N −N`, apart from the session's other requests. */
  additions?: number
  deletions?: number
}

export interface RequestsQuery {
  /** Another repository's, as `owner/name`, wherever it is asked from: the working directory's when absent. */
  repo?: string
  /** Only the requests whose head is this branch. */
  branch?: string
  /** Default `all`. */
  state?: 'open' | 'merged' | 'all'
  /** Keep the requests created at or after this time; merged at or after it with `state: 'merged'`. */
  since?: string
  /** Only the requests of these numbers, however old: read each by its number, not off the newest ones' listing. */
  numbers?: readonly number[]
}

/** The most requests one read answers. */
export const REQUESTS_LIMIT = 50

const FIELDS = 'number,url,state,title,isDraft,headRefName,headRefOid,baseRefName,createdAt,author,mergedAt,mergeCommit,autoMergeRequest,additions,deletions,isCrossRepository'

/** The gh command line for a query: what the test checks, and what runs. */
export function requestsArgs(query: RequestsQuery): string[] {
  return ['pr', 'list', ...(query.repo ? ['--repo', query.repo] : []), '--state', query.state ?? 'all', ...(query.branch ? ['--head', query.branch] : []), '--limit', String(REQUESTS_LIMIT), '--json', FIELDS]
}

interface GhRequest {
  number?: unknown
  url?: unknown
  state?: unknown
  title?: unknown
  isDraft?: unknown
  headRefName?: unknown
  headRefOid?: unknown
  baseRefName?: unknown
  createdAt?: unknown
  author?: { login?: unknown } | null
  mergedAt?: unknown
  mergeCommit?: { oid?: unknown } | null
  autoMergeRequest?: unknown
  additions?: unknown
  deletions?: unknown
  isCrossRepository?: unknown
}

/** gh's OPEN / MERGED / CLOSED, lowercased; anything else reads as closed. */
function stateOf(state: unknown): Request['state'] {
  return state === 'OPEN' ? 'open' : state === 'MERGED' ? 'merged' : 'closed'
}

/** The rows gh printed, as requests; a row without a number and a url is no request. */
export function parseRequests(output: unknown): Request[] {
  if (!Array.isArray(output)) return []
  const requests: Request[] = []
  for (const row of output as GhRequest[]) {
    if (!row || typeof row.number !== 'number' || typeof row.url !== 'string') continue
    requests.push({
      number: row.number,
      url: row.url,
      state: stateOf(row.state),
      title: typeof row.title === 'string' ? row.title : '',
      draft: row.isDraft === true,
      branch: typeof row.headRefName === 'string' ? row.headRefName : '',
      head: typeof row.headRefOid === 'string' ? row.headRefOid : '',
      ...(typeof row.baseRefName === 'string' && row.baseRefName ? { base: row.baseRefName } : {}),
      createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
      ...(typeof row.author?.login === 'string' && row.author.login ? { author: row.author.login } : {}),
      ...(typeof row.mergedAt === 'string' && row.mergedAt ? { mergedAt: row.mergedAt } : {}),
      ...(typeof row.mergeCommit?.oid === 'string' && row.mergeCommit.oid ? { mergeCommit: row.mergeCommit.oid } : {}),
      ...(row.autoMergeRequest && typeof row.autoMergeRequest === 'object' ? { armed: true as const } : {}),
      ...(typeof row.additions === 'number' && typeof row.deletions === 'number' ? { additions: row.additions, deletions: row.deletions } : {}),
    })
  }
  return requests
}

/** The requests at or after `since`: by merge time when only merged ones were asked for, else by creation time. */
export function sinceFilter(requests: Request[], query: RequestsQuery): Request[] {
  if (!query.since) return requests
  const since = query.since
  return requests.filter(r => (query.state === 'merged' ? (r.mergedAt ?? '') : r.createdAt) >= since)
}

/**
 * The requests matching `query`, newest first as gh lists them. Throws when gh cannot answer
 * (not installed, not signed in, no remote): "none" and "could not tell" must not look alike to a
 * caller about to open a request, or keeping a baseline of what it announced. A branch's are this
 * clone's own ({@link ofThisClone}).
 */
export async function listRequests(repo: string, query: RequestsQuery, gh: GhRunner = nodeGhRunner()): Promise<Request[]> {
  if (query.numbers) return requestsNumbered(repo, query.numbers, query.repo, gh)
  const rows = JSON.parse(await gh(requestsArgs(query), repo)) as unknown
  return sinceFilter(parseRequests(query.branch && !query.repo ? await ofThisClone(repo, rows) : rows), query)
}

/**
 * The rows of a branch's listing that are of the branch this clone has: GitHub lists by the branch's name alone, and a
 * stranger's fork may have one of the same name. One from a fork counts where the clone at `cwd` holds the commit it is at,
 * as after a push to the fork or a `gh pr checkout`.
 */
async function ofThisClone(cwd: string, rows: unknown): Promise<unknown> {
  if (!Array.isArray(rows)) return rows
  const git = nodeGitRunner()
  const ours = await Promise.all((rows as (GhRequest | null)[]).map(row => row?.isCrossRepository !== true || git(['cat-file', '-e', `${String(row.headRefOid)}^{commit}`], cwd).then(() => true, () => false)))
  return rows.filter((_row, at) => ours[at])
}

/** The most requests one GraphQL query asks for by their numbers. */
const NUMBERS_AT_ONCE = 100

/** {@link FIELDS} as GitHub's GraphQL names them: its answer is parsed as a listing's rows are. */
const GRAPHQL_FIELDS = 'number url state title isDraft headRefName headRefOid baseRefName createdAt author{login} mergedAt mergeCommit{oid} autoMergeRequest{enabledAt} additions deletions'

/** The gh command line that reads the requests `numbers` of `slug` (`owner/name`), else of the working directory's repository. */
function numberedArgs(numbers: readonly number[], slug: string | undefined): string[] {
  const [owner, name] = slug?.split('/') ?? []
  const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${numbers.map(number => `p${number}:pullRequest(number:${number}){...f}`).join(' ')}}} fragment f on PullRequest{${GRAPHQL_FIELDS}}`
  // gh fills `{owner}` and `{repo}` in for the working directory's repository, only in a -F.
  return ['api', 'graphql', '-f', `query=${query}`, ...(owner && name ? ['-f', `owner=${owner}`, '-f', `name=${name}`] : ['-F', 'owner={owner}', '-F', 'name={repo}'])]
}

/** The requests of these numbers; a number that is no request's is left out. Throws when gh cannot answer. */
async function requestsNumbered(repo: string, numbers: readonly number[], slug: string | undefined, gh: GhRunner): Promise<Request[]> {
  const read = async (some: readonly number[]): Promise<Request[]> => {
    if (some.length === 0) return []
    const answer = JSON.parse(await gh(numberedArgs(some, slug), repo)) as { data?: { repository?: Record<string, unknown> | null } }
    return parseRequests(Object.values(answer.data?.repository ?? {}))
  }
  const found: Request[] = []
  for (let at = 0; at < numbers.length; at += NUMBERS_AT_ONCE) {
    const some = numbers.slice(at, at + NUMBERS_AT_ONCE)
    found.push(
      ...(await read(some).catch(err => {
        // One number that is no request's fails the whole query, gh naming each: the others are asked again without them.
        const missing = new Set([...errorMessage(err).matchAll(/PullRequest with the number of (\d+)/g)].map(match => Number(match[1])))
        if (missing.size === 0) throw err
        return read(some.filter(number => !missing.has(number)))
      })),
    )
  }
  return found
}

/** The most requests a read of the ones merged since a time answers: past it, the oldest go untold. */
export const MERGED_LIMIT = 100

/**
 * The requests merged at or after `since` (an ISO time), newest first: GitHub's search finds them by
 * when they merged, however long ago they were opened. Throws when gh cannot answer.
 */
export async function mergedSince(repo: string, since: string, gh: GhRunner = nodeGhRunner()): Promise<Request[]> {
  const at = new Date(since).toISOString().replace(/\.\d+Z$/, 'Z')
  const listed = parseRequests(JSON.parse(await gh(['pr', 'list', '--state', 'merged', '--search', `merged:>=${at}`, '--limit', String(MERGED_LIMIT), '--json', FIELDS], repo)) as unknown)
  return sinceFilter(listed, { state: 'merged', since: at })
}

/** The open request of a branch, or `undefined`; `undefined` too when gh cannot tell. */
export async function openRequestOf(repo: string, branch: string, gh: GhRunner): Promise<{ number: number; url: string } | undefined> {
  try {
    const [first] = await listRequests(repo, { branch, state: 'open' }, gh)
    return first ? { number: first.number, url: first.url } : undefined
  } catch {
    return undefined
  }
}
