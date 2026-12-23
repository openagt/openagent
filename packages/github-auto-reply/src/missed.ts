import type { GhRunner } from '@openagt/github'
import { allHere } from './opener.js'
import { LOST_MS, MISSED_AFTER_MS, callable, hear, isOver, keyOf, lastBy, latestOf, linkedOn, madeBy, nodes, parseThreads, ran, readDiscussion, readThread, runsOn, startOn, tellRun, toSomeoneElse, withoutEyes, type Answer, type Came, type Ran, type ReadRun, type Said, type Thread } from './replies.js'

/**
 * The second check of a project's repository (#3037): every maintainer's comment, review and line comment, and every
 * comment of a discussion, over {@link MISSED_AFTER_MS} old and of the last day, that has no 👀 on GitHub though an agent
 * takes part in its thread. The first check (`replies.ts`) hands a comment that fits a case it knows, and each "No
 * reaction" issue was one more it did not (#2562, #2758, #2770, #2877, #2909, #3033): this one asks GitHub alone what was
 * written, whether it has a 👀 and whether an agent takes part, never what the first read, handed or kept.
 *
 * An agent takes part in a thread one of this machine's agent accounts opened, wrote on before the comment, or was called
 * on. One a session has already, on its owed list or among what it was given, gets the 👀 that GitHub refused then. Any
 * other goes to the thread's last session here, or starts a new one, as the first check's do, and the log says it was
 * missed. The rest reach no agent, and the log says why, once each: no agent takes part, the session is another machine's,
 * the thread is closed with no session here, or it is over a day old.
 */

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
  /** Those the first check hands in this look, or handed and no run took yet. */
  inHand: ReadonlySet<string>
  parsing: NonNullable<Parameters<typeof parseThreads>[1]>
  /** The threads the first check read: the pull requests among them say which issues they close. */
  threads: readonly Thread[]
  runs: readonly ReadRun[]
  host: string
  /** The account runs use, which a run whose record names none worked as. */
  runsAs: string | undefined
  /** Whether a session may be started: the row is switched on. */
  starts: boolean
  dashboard: () => Promise<string>
  /** A thread with who claimed its ticket and which run opened it, as the first check tells. */
  place: (thread: Thread) => Promise<Thread>
  /** The account a call of `writer` naming `named` works as. */
  accountOf: (writer: string, named: string) => Promise<string | undefined>
  /** From when what a run is given counts, when it was given anything. */
  windowOf: (run: string) => string | undefined
  /** Whether a run has a word already, and the account it works as. */
  held: () => Promise<(word: Came) => { as?: string } | undefined>
  log: (line: string) => void
}

/** What it found: what to hand, the 👀 to put with nothing to hand, and the words left for good. */
export interface MissedFound {
  answers: Answer[]
  eyes: { ids: string[]; as?: string }[]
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

/** How an agent takes part in a thread as `word` is written there: the account that does, when one is named; nothing when none does. */
function takesPart(thread: Thread, word: Came, isCall: boolean, agents: readonly string[]): { account?: string; wrote: boolean } | undefined {
  if (isCall) return { ...(word.named !== undefined ? { account: word.named } : {}), wrote: false }
  if (thread.own !== undefined) return { account: thread.own.account, wrote: true }
  const wrote = lastBy(thread, agents, Date.parse(word.at))
  if (wrote !== undefined) return { account: wrote.by!, wrote: true }
  const call = thread.calls.filter(one => Date.parse(one.at) < Date.parse(word.at)).at(-1)
  return call === undefined ? undefined : { ...(call.named !== undefined ? { account: call.named } : {}), wrote: false }
}

/** The second check, one look of it. */
export async function lookMissed(look: MissedLook): Promise<MissedFound> {
  const { gh, repo, now, from, parsing, log } = look
  const started = Date.now()
  const agents = callable(parsing.agents ?? [], parsing.people ?? [])
  const due = (word: Came): boolean => word.seen !== undefined && Date.parse(word.at) > from && Date.parse(word.at) <= now - MISSED_AFTER_MS && !look.inHand.has(word.seen)
  const spoken = (await spokenSince(look)).map(one => ({ ...one, came: one.came.filter(due) }))
  const listed = new Set(spoken.flatMap(one => one.came.map(word => word.seen!)))
  const left = new Set(look.left.filter(id => listed.has(id)))
  const eyeless = await withoutEyes(gh, repo, [...listed].filter(id => !left.has(id)))
  const answers: Answer[] = []
  const eyes: MissedFound['eyes'] = []
  if (eyeless.size === 0) return { answers, eyes, left: [...left] }
  const held = await look.held()
  const runs = look.runs.map(ran)
  const seeAs = (word: Came, as: string | undefined): void => void eyes.push({ ids: [word.seen!], ...(as !== undefined ? { as } : {}) })
  const leave = (word: Came, why: string): void => {
    if (!left.has(word.seen!)) log(`[github-auto-reply] ${word.url} by @${word.by} reaches no agent: ${why}`)
    left.add(word.seen!)
  }
  const check = async (one: Spoken): Promise<void> => {
    // As when last edited, as the first check keys what it gives a run.
    const missing = one.came.filter(word => eyeless.has(word.seen!)).map(word => ({ ...word, at: eyeless.get(word.seen!)! }))
    const news = missing.filter(word => {
      const has = held(word)
      if (has !== undefined) seeAs(word, has.as)
      return has === undefined
    })
    if (news.length === 0 || Date.now() - started > BUDGET_MS) return
    const read = one.thread ?? (await readThread(gh, repo, one.kind as 'issue' | 'pull request', one.number, parsing))
    if (read === undefined) return
    const thread = await look.place(read)
    const its = runsOn(thread, [...look.threads.filter(other => other.url !== thread.url), thread], runs)
    const isCall = (word: Came): boolean => thread.calls.some(call => call.seen === word.seen)
    const elsewhere = !allHere(linkedOn(thread), await look.dashboard())
    const toRuns = new Map<Ran, Came[]>()
    const toNew = new Map<string, Came[]>()
    for (const word of news) {
      const part = takesPart(thread, word, isCall(word), agents)
      if (part === undefined) {
        leave(word, 'no agent of this computer takes part there')
        continue
      }
      if (Date.parse(word.at) <= now - LOST_MS) {
        leave(word, 'it was over a day old when it was found')
        continue
      }
      // A call goes to the thread's run of the account it names, else to a new one of that account's; any other word to the thread's.
      const account = part.account !== undefined && isCall(word) ? await look.accountOf(word.by ?? 'ghost', part.account) : undefined
      const run = (account === undefined ? its.find(r => r.id === thread.opener) : undefined) ?? latestOf(its.filter(r => account === undefined || (r.as ?? look.runsAs ?? account).toLowerCase() === account.toLowerCase()))
      const aside = !isCall(word) && toSomeoneElse(word.body ?? '', run !== undefined ? (run.as ?? look.runsAs) : part.account, parsing.people)
      if (run !== undefined) {
        if (run.host !== look.host) leave(word, `session ${run.id}, of another computer (${run.host}), has the thread`)
        else if (aside) seeAs(word, run.as)
        else toRuns.set(run, [...(toRuns.get(run) ?? []), word])
      } else if (elsewhere) leave(word, 'a session of another computer has the thread')
      else if (isOver(thread) && !isCall(word) && thread.own === undefined) leave(word, `the ${thread.kind} is ${thread.closed}, and no session here worked on it`)
      // One called there and not at work yet reads the whole thread as it starts: the next check finds its run.
      else if (!look.starts || (!part.wrote && !isCall(word))) continue
      else if (aside) seeAs(word, part.account)
      else toNew.set(part.account?.toLowerCase() ?? '', [...(toNew.get(part.account?.toLowerCase() ?? '') ?? []), { ...word, ...(part.account !== undefined ? { named: part.account } : {}) }])
    }
    for (const [run, came] of toRuns) {
      const since = look.windowOf(run.id) ?? run.turnStartedAt ?? run.endedAt ?? run.startedAt
      const words = came.filter((word, i) => came.findIndex(other => keyOf(other) === keyOf(word)) === i)
      answers.push(tellRun(thread, run, words, { forIt: words, since, called: isCall, mine: thread.kind === 'pull request' && run.for !== thread.url && (run.id === thread.opener || madeBy(thread, run)), account: run.as ?? look.runsAs, late: true }))
      for (const word of words) log(`[github-auto-reply] ${word.url} by @${word.by} was missed: it goes to session ${run.id}`)
    }
    for (const came of toNew.values()) {
      answers.push(startOn(thread, came, came.some(word => !isCall(word))))
      for (const word of came) log(`[github-auto-reply] ${word.url} by @${word.by} was missed: it starts a session${word.named !== undefined ? ` as @${word.named}` : ''}`)
    }
  }
  // One thread that cannot be read leaves the others to be.
  for (const one of spoken) await check(one).catch((err: unknown) => log(`[github-auto-reply] the comments with no 👀 on ${one.kind} #${one.number} could not be looked for: ${err instanceof Error ? err.message : String(err)}`))
  return { answers, eyes, left: [...left] }
}
