import type { GhRunner } from '@openagt/github'
import type { AttentionItem } from '@openagt/hooks'
import { allHere } from './opener.js'
import { LOST_MS, MISSED_AFTER_MS, callable, hear, isOver, lastBy, latestOf, linkedOn, nodes, parseThreads, ran, readDiscussion, readThread, runsOn, withoutEyes, type Came, type Failing, type ReadRun, type Said, type Thread } from './replies.js'

/**
 * The second check of a project's repository (#3037): every maintainer's comment, review and line comment, and every
 * comment of a discussion, over {@link MISSED_AFTER_MS} old and of the last day, that has no 👀 on GitHub though an agent
 * takes part in its thread. The first check (`replies.ts`) hands every comment within seconds; each "No reaction" issue was
 * a case it did not know (#2562, #2758, #2770, #2877, #2909, #3033). This one asks GitHub alone what was written,
 * whether it has a 👀 and whether an agent takes part, never what the first read, handed or kept.
 *
 * It hands nothing over: a comment it finds is a bug of the first, and handing it over late would hide the bug behind a
 * slow answer (#3040, Rom: "I'd rather have it loudly fail instead of a silent recover"). It is said to the person, in
 * "Waiting on human" and its notifications ({@link missedItems}), and in the log, until it has a 👀: someone's own says it
 * was dealt with.
 *
 * An agent takes part in a thread one of this machine's agent accounts opened, wrote on before the comment, or was called
 * on. The comments that rightly reach no agent are in the log alone, with why, once each: no agent takes part, the session
 * is another machine's, the thread is closed with no session here, or it is over a day old.
 */

/** A comment the first check missed: its id and its address on GitHub, who wrote it and when, where, and what went wrong. */
export interface MissedWord {
  id: string
  url: string
  by: string
  at: string
  /** The thread, in short: "#2925", "brillout/release-me#59". */
  on: string
  why: string
}

/** What the person is told of the comments missed: one item each, until it has a 👀. `scope`: the project whose they are, or this computer. */
export const missedItems = (missed: readonly MissedWord[], scope: 'project' | 'computer'): AttentionItem[] =>
  missed.map(word => ({ kind: 'waiting', scope, id: word.url, words: 'Comment missed', title: `@${word.by}'s comment on ${word.on}`, detail: word.why, since: word.at, fix: { label: 'Open comment', href: word.url } }))

/** How long the reply check fails in a row before the person is told, and how long after its last failure they still are: the scheduler may be off since. */
const FAILING_MS = 5 * 60_000
const FAILED_LATELY_MS = 15 * 60_000

/** What the person is told of a reply check that keeps failing: no comment on the project reaches an agent meanwhile (#3040: telefunc's failed over 1700 times, and nobody knew). */
export const failingItems = (failing: Failing | undefined, now = Date.now()): AttentionItem[] =>
  failing === undefined || Date.parse(failing.at) - Date.parse(failing.since) < FAILING_MS || now - Date.parse(failing.at) > FAILED_LATELY_MS
    ? []
    : [{ kind: 'waiting', scope: 'project', id: 'reply-check-failing', words: 'Comments not read', title: 'No GitHub comment reaches an agent', detail: failing.why, since: failing.since }]

/** A thread's words as GitHub lists the repository's latest: where they were written, and they, as {@link hear} reads them. */
interface Spoken {
  kind: Thread['kind']
  number: number
  came: Came[]
  /** A discussion, read whole. */
  thread?: Thread
}

/** What the second check asks, and what it is told of the look it is part of. */
export interface MissedLook {
  gh: GhRunner
  /** The project's folder. */
  repo: string
  now: number
  /** The words written since then are its to answer for. */
  from: number
  /** Those it left for good before, by GitHub's ids: each is judged, and logged, once. */
  left: readonly string[]
  /** Those it found missed before: each is logged once. */
  known: readonly MissedWord[]
  /** Those the first check hands in this look, or handed and no run took yet. */
  inHand: ReadonlySet<string>
  parsing: NonNullable<Parameters<typeof parseThreads>[1]>
  /** The threads the first check read: the pull requests among them say which issues they close. */
  threads: readonly Thread[]
  runs: readonly ReadRun[]
  host: string
  /** Whether a session may be started: the row is switched on. */
  starts: boolean
  dashboard: () => Promise<string>
  /** A thread with who claimed its ticket and which run opened it, as the first check tells. */
  place: (thread: Thread) => Promise<Thread>
  /** Which run has a word already, by its id. */
  held: () => Promise<(word: Came) => string | undefined>
  log: (line: string) => void
}

/** What it found: the comments missed, all of them each time, and those left for good. */
export interface MissedFound {
  missed: MissedWord[]
  left: string[]
}

type Node = Record<string, unknown>
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

/** The most pages of a hundred one list is read: a repository with more in a day is read as far as that. */
const PAGES = 10

/** How long it goes on to one more thread: the scheduler ends a check at a minute, the first one with it. The threads left are the next one's. */
const BUDGET_MS = 20_000

/** The gh command line of the reviews of the pull requests changed last, and of the discussions changed last, which REST lists for no repository. */
export function latelyArgs(): string[] {
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { url
    pullRequests(first: 30, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number reviews(last: 30) { nodes { id author { login } authorAssociation body submittedAt url } } } }
    discussions(first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number updatedAt } } } }`
  return ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${query}`]
}

/** What was written on the repository since `from`, by thread, a maintainer's words alone. */
async function spokenSince({ gh, repo, from, parsing }: MissedLook): Promise<Spoken[]> {
  const called = callable(parsing.agents ?? [], parsing.people ?? [])
  const found = new Map<string, Spoken>()
  const said = (kind: Thread['kind'], number: number, node: Node, line: string, short: string, thread?: string): void => {
    const words: Said = { calls: [], talk: [], replies: [] }
    hear(words, called, node, text(node['createdAt']), line, short, thread)
    const key = `${kind} ${number}`
    const one = found.get(key) ?? { kind, number, came: [] }
    one.came.push(...words.calls, ...words.talk)
    found.set(key, one)
  }
  const list = async (path: string): Promise<Node[]> => {
    const all: Node[] = []
    for (let page = 1; page <= PAGES; page++) {
      const got = JSON.parse(await gh(['api', `${path}?since=${new Date(from).toISOString()}&per_page=100&page=${page}`], repo)) as Node[]
      all.push(...got)
      if (got.length < 100) break
    }
    return all
  }
  /** A comment of REST's as GraphQL answers one, which is how {@link hear} reads it. */
  const asWords = (node: Node): Node => ({ id: node['node_id'], author: node['user'], authorAssociation: node['author_association'], body: node['body'], createdAt: node['created_at'], url: node['html_url'] })
  const by = (node: Node): string => text((node['author'] as Node | null)?.['login']) ?? 'someone'
  const [comments, lines, lately] = await Promise.all([list('repos/{owner}/{repo}/issues/comments'), list('repos/{owner}/{repo}/pulls/comments'), gh(latelyArgs(), repo).then(answered => (JSON.parse(answered) as { data?: { repository?: Node } }).data?.repository)])
  for (const node of [...comments, ...lines].map(one => ({ one, words: asWords(one) }))) {
    const where = /\/(issues|pull)\/(\d+)#/.exec(text(node.words['url']) ?? '')
    if (where === null) continue
    const [kind, number] = [where[1] === 'pull' ? ('pull request' as const) : ('issue' as const), Number(where[2])]
    const who = by(node.words)
    const path = text(node.one['path'])
    if (path === undefined) {
      said(kind, number, node.words, `@${who} commented (${node.words['url']})`, `@${who} on #${number}`)
      continue
    }
    const on = `${path}${typeof node.one['line'] === 'number' ? ` line ${node.one['line']}` : ''}`
    const first = node.one['in_reply_to_id']
    said(kind, number, node.words, `@${who} on ${on} (${node.words['url']})`, `@${who} on #${number}, ${on}`, typeof first === 'number' ? String(node.words['url']).replace(/#.*$/, `#discussion_r${first}`) : text(node.words['url']))
  }
  for (const pr of nodes(lately?.['pullRequests'])) {
    for (const review of nodes(pr['reviews'])) said('pull request', Number(pr['number']), { ...review, createdAt: review['submittedAt'] }, `@${by(review)} reviewed (${review['url']})`, `@${by(review)} reviewed #${pr['number']}`)
  }
  const changed = (nodes(lately?.['discussions']) as { number: number; updatedAt: string }[]).filter(one => Date.parse(one.updatedAt) > from)
  for (const { number, discussion } of await Promise.all(changed.map(async ({ number }) => ({ number, discussion: await readDiscussion(gh, repo, number) })))) {
    const thread = discussion !== undefined ? parseThreads({ data: { repository: { url: lately?.['url'], discussions: { nodes: [discussion] } } } }, parsing)[0] : undefined
    if (thread !== undefined) found.set(`discussion ${number}`, { kind: 'discussion', number, came: [...thread.calls, ...thread.talk], thread })
  }
  return [...found.values()]
}

/** How an agent takes part in a thread as `word` is written there: it was called, by the word itself or before it, or it opened the thread or wrote on it. */
function takesPart(thread: Thread, word: Came, agents: readonly string[]): 'called' | 'wrote' | undefined {
  if (thread.calls.some(call => call.seen === word.seen)) return 'called'
  if (thread.own !== undefined || lastBy(thread, agents, Date.parse(word.at)) !== undefined) return 'wrote'
  return thread.calls.some(call => Date.parse(call.at) < Date.parse(word.at)) ? 'called' : undefined
}

/** The second check, one look of it. */
export async function lookMissed(look: MissedLook): Promise<MissedFound> {
  const { gh, repo, now, from, parsing, log } = look
  const started = Date.now()
  const agents = callable(parsing.agents ?? [], parsing.people ?? [])
  const due = (word: Came): boolean => word.seen !== undefined && Date.parse(word.at) > from && Date.parse(word.at) <= now - MISSED_AFTER_MS && !look.inHand.has(word.seen)
  // A call that names two agents is two of the first check's, and one comment.
  const spoken = (await spokenSince(look)).map(one => ({ ...one, came: one.came.filter((word, i) => due(word) && one.came.findIndex(other => other.seen === word.seen) === i) }))
  const listed = new Set(spoken.flatMap(one => one.came.map(word => word.seen!)))
  const left = new Set(look.left.filter(id => listed.has(id)))
  const eyeless = await withoutEyes(gh, repo, [...listed].filter(id => !left.has(id)))
  const missed: MissedWord[] = []
  if (eyeless.size === 0) return { missed, left: [...left] }
  const held = await look.held()
  const runs = look.runs.map(ran)
  const leave = (word: Came, why: string): void => {
    log(`[github-auto-reply] ${word.url} by @${word.by} reaches no agent: ${why}`)
    left.add(word.seen!)
  }
  const miss = (word: Came, on: number, why: string): void => {
    if (!look.known.some(one => one.id === word.seen)) log(`[github-auto-reply] MISSED: ${word.url} by @${word.by}: ${why}`)
    missed.push({ id: word.seen!, url: word.url ?? '', by: word.by ?? 'someone', at: word.at, on: `#${on}`, why })
  }
  const check = async (one: Spoken): Promise<void> => {
    const news = one.came.filter(word => {
      if (!eyeless.has(word.seen!)) return false
      const run = held(word)
      if (run !== undefined) miss(word, one.number, `Session ${run} has it, but GitHub refused its 👀`)
      return run === undefined
    })
    if (news.length === 0) return
    // Found missed before, and not read again in time: missed still.
    if (Date.now() - started > BUDGET_MS) return void missed.push(...look.known.filter(word => news.some(({ seen }) => seen === word.id)))
    const read = one.thread ?? (await readThread(gh, repo, one.kind as 'issue' | 'pull request', one.number, parsing))
    if (read === undefined) return
    const thread = await look.place(read)
    const run = latestOf(runsOn(thread, [...look.threads.filter(other => other.url !== thread.url), thread], runs))
    const elsewhere = !allHere(linkedOn(thread), await look.dashboard())
    for (const word of news) {
      const part = takesPart(thread, word, agents)
      const isCall = thread.calls.some(call => call.seen === word.seen)
      if (part === undefined) leave(word, 'no agent of this computer takes part there')
      else if (Date.parse(word.at) <= now - LOST_MS) leave(word, 'it was over a day old when it was found')
      else if (run !== undefined && run.host !== look.host) leave(word, `session ${run.id}, of another computer (${run.host}), has the thread`)
      else if (run !== undefined) miss(word, one.number, `Session ${run.id} never got it`)
      else if (elsewhere) leave(word, 'a session of another computer has the thread')
      else if (isOver(thread) && !isCall && thread.own === undefined) leave(word, `the ${thread.kind} is ${thread.closed}, and no session here worked on it`)
      else if (look.starts) miss(word, one.number, 'No session was started for it')
    }
  }
  // One thread that cannot be read leaves the others to be.
  for (const one of spoken) await check(one).catch((err: unknown) => log(`[github-auto-reply] the comments with no 👀 on ${one.kind} #${one.number} could not be looked for: ${err instanceof Error ? err.message : String(err)}`))
  return { missed, left: [...left] }
}
