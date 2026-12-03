import { mkdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { listRuns, type RunCard } from '@openagt/agent-driver'
import { errorMessage } from '@openagt/git-branches'
import type { GitRunner } from '@openagt/hooks'
import { COMMENT_MARK, byline, calledAs, nodeGhRunner, pushFork, writeComment, type CalledAs, type GhRunner } from '@openagt/github'

/**
 * What came on the project's open issues and pull requests for this machine's agents (#2042): the
 * check of a scheduler's row with `each`. It prints one item per run: `{ "run": "<id>", "text":
 * "…" }` for a run to continue with its words, `{ "for": "<address>", "text": "…" }` for a thread
 * no run is on, where someone called the agent, and the scheduler starts a run for it, its record
 * naming the thread, so the next call there finds that run. Each comment and review it hands a run
 * gets 👀 at once, so who wrote sees the agent saw it; the agent's answer comes later, a comment of
 * its own.
 *
 * A thread's run is the run that last worked on it: one started for it, or, on a pull request, one
 * whose branch is the request's, as the run's record keeps it, whoever opened the request, the
 * run's agent with any tool or a person, and whether the run could tell its pull request or not.
 * The request's branch is on the project's repository, or on the fork this machine pushes to (an
 * account that cannot write to the project pushes there); another fork's is someone else's.
 * Only a thread whose run is this machine's and has ended: only this machine holds that run's
 * conversation, and a thread another run still works on is that run's.
 *
 * New, for a run, is after it last ended: no time is kept anywhere. Something that comes while the
 * run still works is found at the first look after it ends; and what came before it ended, the run
 * saw or left, so a red check it chose to leave does not wake it again and again. For a thread no
 * run is on, new is after the row was switched on on this machine (`--since`): a call made before
 * starts nothing. Without `--since`, no run is started.
 *
 * On a machine shared by a team (Team mode), a run started for a thread works as the agent account
 * of the person who called the agent (the last call's writer): the one they added in Permissions,
 * the one they picked for their runs when they added several. Someone not on the team, or with no
 * account of their own here, starts no run: one comment on the thread says why, once a call, as it
 * is found again at every look while no run is on the thread. A run continued for a thread goes on
 * as the account it worked as. Off, a run works as the account runs use.
 *
 * What counts, of a maintainer's words only: a person who can write to the repository, GitHub's
 * owner, member or collaborator, when written or last edited. One that carries the 🤖 line, or the
 * hidden mark of a comment `comment` wrote, is an agent's, posted with a person's account, and
 * never counts; nor does anyone else's.
 * - on an issue, and on a pull request that is not the agent's own (a person's, an outside
 *   contributor's, one an agent was called on): its text, a comment, a review or a line comment
 *   that calls the agent: `/agent`, a word of its own anywhere in it. Other words are people talking;
 * - on the agent's own pull request, one whose branch a run of this machine made, a run started for
 *   no other pull request: every comment, review and line comment, `/agent` or not, as a person
 *   who opened a pull request answers every review of it (vikejs/vike#3820); its text is the
 *   agent's own. Also a check that turned red, with no word, nobody writes one; and a conflict with
 *   the base branch, once the base branch moved.
 * All that came since the run ended is handed to it in one wake.
 *
 * One GitHub call a look, whatever the number of threads. A look can be every few seconds (a row's
 * `check-every`), so it first asks GitHub whether any issue or comment of the repository changed,
 * by the answer it last had (its ETag): "not modified" is free, and then nothing is read. Reviews
 * with no line comments, red checks and conflicts have no such question, so the whole read is made
 * at least once a minute anyway. What the questions last answered and when the last whole read was
 * are a cache in the clone's own `.git` folder, never what decides what is new.
 */

/** How long a whole read holds when nothing changed: reviews, checks and conflicts are seen at least this often. */
export const WHOLE_READ_EVERY_MS = 60_000

/** The cheap questions: did an issue or a pull request change, a conversation's comment, a comment on a line. */
const CHANGED = {
  threads: 'repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1',
  comments: 'repos/{owner}/{repo}/issues/comments?sort=updated&direction=desc&per_page=1',
  lineComments: 'repos/{owner}/{repo}/pulls/comments?sort=updated&direction=desc&per_page=1',
} as const

/** What the cheap questions last answered, by their ETags, and when the last whole read was. */
interface Looked {
  etags: Partial<Record<keyof typeof CHANGED, string>>
  wholeAt?: number
}

/** The open issues, and the open pull requests, one GitHub call reads, newest change first. */
export const REPLIES_LIMIT = 50

/** The authors whose words count: those who can write to the repository. */
const MAINTAINERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

/** What an agent puts on what it posts. */
const AGENT_MARK = '🤖'

/** The hidden line of the comment that says why a call started no run: a call before it is answered. */
export const NO_RUN_MARK = '<!-- openagent:no-run -->'

/** The word that calls the agent: `/agent` with nothing of a word or a path on either side. */
export const MENTION = /(?<![\w/])\/agent(?![\w/-])/

/** A check's ending that is red. */
const RED = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED', 'ERROR', 'CANCELLED'])

/** The words of a thread, a comment or a review, as the query reads them. */
const WORDS = 'id author { login } authorAssociation body createdAt lastEditedAt url'

const QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: ${REPLIES_LIMIT}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { number title ${WORDS} comments(last: 30) { nodes { ${WORDS} } } }
    }
    pullRequests(states: OPEN, first: ${REPLIES_LIMIT}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number title ${WORDS} mergeable headRefName isCrossRepository headRepository { nameWithOwner }
        baseRef { name target { ... on Commit { committedDate } } }
        comments(last: 30) { nodes { ${WORDS} } }
        reviews(last: 30) {
          nodes {
            id author { login } authorAssociation body state submittedAt lastEditedAt url
            comments(first: 30) { nodes { ${WORDS} path line } }
          }
        }
        commits(last: 1) {
          nodes { commit { statusCheckRollup { contexts(first: 50) { nodes {
            __typename
            ... on CheckRun { name conclusion completedAt detailsUrl }
            ... on StatusContext { context state createdAt targetUrl }
          } } } } }
        }
      }
    }
  }
}`

/** The gh command line of the one read: the repository is the one the working directory is in. */
export function repliesArgs(): string[] {
  return ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${QUERY}`]
}

/** One thing that came on a thread, as a run is told it, and the words it is when a person's, by GitHub's id, for their 👀. */
interface Came {
  at: string
  line: string
  seen?: string
  /** Who wrote it, by GitHub login: none for a red check or a conflict. */
  by?: string
}

/** An open issue or pull request as read: where it is, its pull request's branch, and what came on it, each with when. */
export interface Thread {
  kind: 'issue' | 'pull request'
  number: number
  url: string
  title: string
  /** A pull request's branch on the project's repository or on the fork this machine pushes to; none for an issue, and none for another fork's: its branch of a run's branch name is someone else's. */
  branch?: string
  /** Whether the pull request comes from another fork. */
  fork?: true
  /** The maintainers' words that call the agent. */
  calls: Came[]
  /** The maintainers' other comments, reviews and line comments: what wakes the agent on its own pull request with no call, as a person answers every review. */
  talk: Came[]
  /** A pull request's red checks and its conflict: what wakes the agent on its own pull request with no word. */
  broken: Came[]
  /** When a comment last said why a call here started no run ({@link NO_RUN_MARK}). */
  noRunAt?: string
}

type Node = Record<string, unknown>

const nodes = (value: unknown): Node[] => {
  const list = (value as { nodes?: unknown } | null | undefined)?.nodes
  return Array.isArray(list) ? list.filter((n): n is Node => typeof n === 'object' && n !== null) : []
}
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
const author = (node: Node): string | undefined => text((node['author'] as Node | null | undefined)?.['login'])
const login = (node: Node): string => author(node) ?? 'someone'

/** A call's writer, by GitHub login, when GitHub says one. */
const by = (node: Node): { by?: string } => (author(node) !== undefined ? { by: author(node)! } : {})

/** When words were written, or last edited when that is later: an edit that adds a call is a call. */
const writtenAt = (node: Node, written: string): string | undefined => {
  const at = text(node[written])
  const edited = text(node['lastEditedAt'])
  return at === undefined ? undefined : edited !== undefined && Date.parse(edited) > Date.parse(at) ? edited : at
}

/** A comment's or a review's id, for its 👀. */
const seen = (node: Node): { seen?: string } => (text(node['id']) !== undefined ? { seen: text(node['id'])! } : {})

/** A maintainer's words that are no agent's, and whether they call the agent: what counts of a thread's text, a comment or a review. */
function maintainers(node: Node): { body: string; call: boolean } | undefined {
  const body = text(node['body'])?.trim()
  if (!body || body.includes(AGENT_MARK) || body.includes(COMMENT_MARK) || !MAINTAINERS.has(String(node['authorAssociation']))) return undefined
  return { body, call: MENTION.test(body) }
}

/** A thread's maintainers' words, by whether they call the agent. */
interface Said {
  calls: Came[]
  talk: Came[]
}

/** Add `node`'s words, written at `at` and said as `line` before them, to what a thread's maintainers said: none of anyone else's, or with no time. */
function hear(said: Said, node: Node, at: string | undefined, line: string): void {
  const words = maintainers(node)
  if (words && at) said[words.call ? 'calls' : 'talk'].push({ at, line: `${line}:\n${words.body}`, ...seen(node), ...by(node) })
}

/** A thread's maintainers' words: its own text when it calls the agent (without a call it is no comment, and on the agent's own pull request the agent's), and its conversation's comments. */
function threadWords(thread: Node): Said {
  const said: Said = { calls: [], talk: [] }
  if (maintainers(thread)?.call) hear(said, thread, writtenAt(thread, 'createdAt'), `@${login(thread)} opened it (${thread['url']})`)
  for (const comment of nodes(thread['comments'])) hear(said, comment, writtenAt(comment, 'createdAt'), `@${login(comment)} commented (${comment['url']})`)
  return said
}

/** When the last comment that said why a call started no run was written, among a thread's comments. */
function noRunAt(thread: Node): { noRunAt?: string } {
  const at = nodes(thread['comments'])
    .filter(comment => text(comment['body'])?.includes(NO_RUN_MARK))
    .flatMap(comment => (text(comment['createdAt']) !== undefined ? [text(comment['createdAt'])!] : []))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0]
  return at !== undefined ? { noRunAt: at } : {}
}

/** The open issues and pull requests GitHub answered, each with what came on it; one it answered in a shape not known is left out. `fork` is the repository this machine pushes to, when not the project's own. */
export function parseThreads(output: unknown, fork?: string): Thread[] {
  const repository = ((output as Node | null)?.['data'] as Node | null | undefined)?.['repository'] as Node | null | undefined
  const threads: Thread[] = []
  const known = (node: Node): node is Node & { number: number; url: string } => typeof node['number'] === 'number' && typeof node['url'] === 'string'
  for (const issue of nodes(repository?.['issues'])) {
    if (known(issue)) threads.push({ kind: 'issue', number: issue.number, url: issue.url, title: text(issue['title']) ?? '', ...threadWords(issue), broken: [], ...noRunAt(issue) })
  }
  for (const pr of nodes(repository?.['pullRequests'])) {
    if (!known(pr) || typeof pr['headRefName'] !== 'string' || typeof pr['isCrossRepository'] !== 'boolean') continue
    const said = threadWords(pr)
    for (const review of nodes(pr['reviews'])) {
      hear(said, review, writtenAt(review, 'submittedAt'), `@${login(review)} ${review['state'] === 'CHANGES_REQUESTED' ? 'requested changes' : 'reviewed'} (${review['url']})`)
      // A review's line comments count one by one, each by its own words: a reply in a line comment's thread is one too.
      for (const comment of nodes(review['comments'])) {
        const where = `${comment['path']}${typeof comment['line'] === 'number' ? ` line ${comment['line']}` : ''}`
        hear(said, comment, writtenAt(comment, 'createdAt'), `@${login(comment)} on ${where} (${comment['url']})`)
      }
    }
    const broken: Came[] = []
    const commit = (nodes(pr['commits'])[0]?.['commit'] as Node | undefined)?.['statusCheckRollup'] as Node | null | undefined
    for (const check of nodes(commit?.['contexts'])) {
      const run = check['__typename'] === 'CheckRun'
      const ending = String(run ? check['conclusion'] : check['state'])
      const at = text(run ? check['completedAt'] : check['createdAt'])
      if (at && RED.has(ending)) broken.push({ at, line: `The check "${run ? check['name'] : check['context']}" failed (${(run ? check['detailsUrl'] : check['targetUrl']) ?? 'no link'}).` })
    }
    const base = pr['baseRef'] as Node | null | undefined
    const moved = text((base?.['target'] as Node | null | undefined)?.['committedDate'])
    if (pr['mergeable'] === 'CONFLICTING' && moved) broken.push({ at: moved, line: `It conflicts with ${base?.['name']}, which moved since.` })
    const head = text((pr['headRepository'] as Node | null | undefined)?.['nameWithOwner'])
    const another = pr['isCrossRepository'] === true && (fork === undefined || head?.toLowerCase() !== fork.toLowerCase())
    threads.push({ kind: 'pull request', number: pr.number, url: pr.url, title: text(pr['title']) ?? '', ...(another ? { fork: true as const } : { branch: pr['headRefName'] }), ...said, broken, ...noRunAt(pr) })
  }
  return threads
}

/**
 * What the scheduler is told for a thread: the run to continue, or what a new run is for, the
 * branch it works on, and on a machine shared by a team the GitHub account it works as, with the words.
 */
export type Told = { run: string; text: string } | { for: string; branch?: string; gitAccount?: string; text: string }

/** The same, and the words among it, by GitHub's ids, for their 👀: a red check or a conflict is none. A new run's, its thread's number and who called last. */
export type Answer = Told & { seen: string[]; number?: number; by?: string }

/** A run as a thread's: its branch, what it was started for, whether it still works, when it ended, its machine. */
interface Ran {
  id: string
  branch?: string
  for?: string
  running: boolean
  endedAt?: string
  host?: string
}

function ran(card: RunCard): Ran {
  const started = card.caller?.['for']
  const host = card.caller?.['host']
  return { id: card.id, ...(card.branch !== undefined ? { branch: card.branch } : {}), ...(typeof started === 'string' ? { for: started } : {}), running: card.status === 'running', ...(card.endedAt !== undefined ? { endedAt: card.endedAt } : {}), ...(typeof host === 'string' ? { host } : {}) }
}

/** Oldest first, and only what came after `since`. ISO times compare as text only in one shape: GitHub's have no fraction, a record's do. */
const cameAfter = (came: Came[], since: string): Came[] => came.filter(c => Date.parse(c.at) > Date.parse(since)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

const told = (head: string, came: Came[]): { text: string; seen: string[] } => ({ text: [head, ...came.map(c => `- ${c.line}`)].join('\n'), seen: came.flatMap(c => (c.seen !== undefined ? [c.seen] : [])) })

/**
 * For each thread with something new: its run, when that run is this machine's and has ended, and
 * the words it is told; or, for a thread no run was ever on, what a new run is for, with the calls
 * made there since `since`. A thread a run still works on, on any machine, is left to it.
 */
export function answersFor(threads: Thread[], cards: RunCard[], host: string, since?: string): Answer[] {
  const runs = cards.map(ran)
  const answers: Answer[] = []
  for (const thread of threads) {
    const its = runs.filter(r => r.for === thread.url || (thread.branch !== undefined && r.branch === thread.branch))
    if (its.some(r => r.running)) continue
    const last = its.filter(r => r.endedAt !== undefined).sort((a, b) => Date.parse(b.endedAt!) - Date.parse(a.endedAt!))[0]
    const name = `${thread.kind} #${thread.number} (${thread.url})`
    if (last === undefined) {
      // A call a comment already said started no run is answered: only one after it counts.
      const after = since !== undefined && thread.noRunAt !== undefined && Date.parse(thread.noRunAt) > Date.parse(since) ? thread.noRunAt : since
      const came = after !== undefined ? cameAfter(thread.calls, after) : []
      const on = thread.branch !== undefined ? `, on its branch ${thread.branch}` : thread.fork ? ', from a fork: you are not on its branch, and cannot push to it' : ''
      const writer = came.at(-1)?.by
      if (came.length > 0) answers.push({ for: thread.url, ...(thread.branch !== undefined ? { branch: thread.branch } : {}), ...told(`You are called on ${name}, "${thread.title}"${on}:`, came), number: thread.number, ...(writer !== undefined ? { by: writer } : {}) })
      continue
    }
    if (last.host !== host) continue
    // The agent's own pull request: its run made the branch, and no run was started for the request. Every word of a
    // maintainer's wakes it there, as a person answers every review of their own pull request; elsewhere only a call.
    const own = thread.kind === 'pull request' && !its.some(r => r.for === thread.url)
    const came = cameAfter([...thread.calls, ...(own ? [...thread.talk, ...thread.broken] : [])], last.endedAt!)
    if (came.length > 0) answers.push({ run: last.id, ...told(`On ${own ? `your ${name}` : name}, since you ended:`, came) })
  }
  return answers
}

/**
 * Whether what `path` answers changed since the answer whose ETag is `etag`, and the ETag now. gh
 * says "not modified" as a failure, `HTTP 304`; any other failure throws.
 */
async function changedSince(gh: GhRunner, repo: string, path: string, etag: string | undefined): Promise<{ changed: boolean; etag?: string }> {
  try {
    const answered = await gh(['api', '--include', ...(etag !== undefined ? ['-H', `If-None-Match: ${etag}`] : []), path], repo)
    const now = /^etag:\s*(.+?)\s*$/im.exec(answered)?.[1]
    return { changed: true, ...(now !== undefined ? { etag: now } : {}) }
  } catch (err) {
    if (/\bHTTP 304\b/.test(errorMessage(err))) return { changed: false, ...(etag !== undefined ? { etag } : {}) }
    throw err
  }
}

/** Where the cache is: the clone's own `.git` folder; none for a checkout whose `.git` is no folder. */
async function lookedPath(repo: string): Promise<string | undefined> {
  const git = join(repo, '.git')
  return (await stat(git).then(s => s.isDirectory(), () => false)) ? join(git, 'openagent', 'replies.json') : undefined
}

async function readLooked(path: string | undefined): Promise<Looked> {
  if (path === undefined) return { etags: {} }
  const read = await readFile(path, 'utf8').then(text => JSON.parse(text) as Partial<Looked>, () => ({}) as Partial<Looked>)
  return { etags: typeof read.etags === 'object' && read.etags !== null ? read.etags : {}, ...(typeof read.wholeAt === 'number' ? { wholeAt: read.wholeAt } : {}) }
}

async function writeLooked(path: string | undefined, looked: Looked): Promise<void> {
  if (path === undefined) return
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(looked))
}

/** Forget what the looks at a project's repository last had: its cache, and its folder once nothing else is in it. */
export async function forgetLooks(repo: string): Promise<void> {
  const path = await lookedPath(repo)
  if (path === undefined) return
  await rm(path, { force: true })
  await rmdir(dirname(path)).catch(() => {})
}

/** The gh command line of 👀 on each thread, comment and review of `ids`, by GitHub's ids, in one call. */
export function seenArgs(ids: string[]): string[] {
  const reactions = ids.map((id, i) => `r${i}: addReaction(input: { subjectId: ${JSON.stringify(id)}, content: EYES }) { clientMutationId }`)
  return ['api', 'graphql', '-f', `query=mutation { ${reactions.join(' ')} }`]
}

/**
 * What came on the project's open issues and pull requests for this machine's agents, as a
 * scheduler's row reads it, each call among it given 👀; with `since`, the threads no run is on
 * where someone called the agent since then too. Throws when GitHub cannot answer.
 */
export async function listReplies(
  repo: string,
  deps: { gh?: GhRunner; git?: GitRunner; host?: string; runs?: () => Promise<RunCard[]>; now?: () => number; cache?: string; since?: string; calledAs?: (writer: string) => Promise<CalledAs | undefined> } = {},
): Promise<Told[]> {
  const cards = await (deps.runs ?? (() => listRuns(repo)))()
  const host = deps.host ?? hostname()
  // Nothing to resume and no thread to start for asks GitHub nothing.
  if (deps.since === undefined && !cards.some(card => card.caller?.['host'] === host && card.endedAt !== undefined)) return []
  const gh = deps.gh ?? nodeGhRunner()
  const now = (deps.now ?? Date.now)()
  const cache = deps.cache ?? (await lookedPath(repo))
  const looked = await readLooked(cache)
  const etags: Looked['etags'] = {}
  let changed = false
  for (const what of Object.keys(CHANGED) as (keyof typeof CHANGED)[]) {
    const asked = await changedSince(gh, repo, CHANGED[what], looked.etags[what])
    if (asked.etag !== undefined) etags[what] = asked.etag
    changed ||= asked.changed
  }
  if (!changed && looked.wholeAt !== undefined && now - looked.wholeAt < WHOLE_READ_EVERY_MS) return []
  const answered = await gh(repliesArgs(), repo)
  const found = answersFor(parseThreads(JSON.parse(answered) as unknown, await pushFork(repo, deps.git)), cards, host, deps.since)
  const answers = await asCallers(repo, gh, found, deps.calledAs ?? (writer => calledAs(writer)))
  // GitHub keeps one 👀 a person: one put again, at a look that finds the same comment while its
  // run cannot start yet, is no second. One that could not be put leaves the answer to come.
  const ids = answers.flatMap(a => a.seen)
  if (ids.length > 0) await gh(seenArgs(ids), repo).catch(() => undefined)
  await writeLooked(cache, { etags, wholeAt: now })
  return answers.map(({ seen: _seen, number: _number, by: _by, ...answer }) => answer)
}

/**
 * Each new run as the account of the person who called, on a machine shared by a team; a call
 * that can start none is left out, and its thread told why in one comment. One that could not be
 * posted is tried again at the next look, which finds the call again.
 */
async function asCallers(repo: string, gh: GhRunner, answers: Answer[], as: (writer: string) => Promise<CalledAs | undefined>): Promise<Answer[]> {
  const kept: Answer[] = []
  for (const answer of answers) {
    if (!('for' in answer)) {
      kept.push(answer)
      continue
    }
    // A writer GitHub no longer names is its deleted user's, "ghost": on no team.
    const called = await as(answer.by ?? 'ghost')
    if (called === undefined) kept.push(answer)
    else if (called.ok) kept.push({ ...answer, gitAccount: called.login })
    else if (answer.number !== undefined) await writeComment(repo, answer.number, `${called.why}\n\n${NO_RUN_MARK}`, await byline(undefined), gh).catch(() => undefined)
  }
  return kept
}
