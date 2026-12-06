import { mkdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { dropQueuedParts, listCopiedSessions, listRuns, queueWhileWorking, type RunCard } from '@openagt/agent-driver'
import { errorMessage } from '@openagt/git-branches'
import { sessionsHome, type GitRunner, type InboxLine, type QueuedPart } from '@openagt/hooks'
import { COMMENT_MARK, calledAs, nodeGhRunner, pushFork, type CalledAs, type GhRunner } from '@openagt/github'

/**
 * What came on the project's open issues and pull requests for this machine's agents (#2042): the
 * check of a scheduler's row with `each`. It prints one item per run: `{ "run": "<id>", "text":
 * "…" }` for a run to continue with its words, `{ "for": "<address>", "text": "…" }` for a thread
 * no run is on, where someone called the agent, and the scheduler starts a run for it, its record
 * naming the thread, so the next call there finds that run. Each comment and review it hands a run
 * gets 👀 once that run really goes on with it, so who wrote sees the agent saw it; the agent's
 * answer comes later, a comment of its own.
 *
 * A run that works is not waited on: what comes on its thread is queued to it at once (#3841), as
 * a message for after its turn, the queue a person fills with ⌘Enter, one line a thing with its
 * link under it ("@brillout on #3841, src/a.ts line 3: Why? Let's remove?"), and gets its 👀 then.
 * Its session's page shows it waiting over the box, to send now, edit or remove; the next things
 * join it while it waits (its `group`), so a turn has one such message, not one each. Each thing is
 * a part of it, and it ends on one line: answer only what you have not answered yet. A run may read
 * its pull request on its own while it works: what its account answered meanwhile, and what is gone
 * from GitHub, is taken out of the message at each look and again just before it is sent (this
 * package's run step, {@link noLongerAsked}); none left, it is taken back and nothing is sent. A
 * person's own queued messages are no part of it, and never touched.
 *
 * What it hands is kept, with the words' ids, in its cache ({@link Handed}). A scheduler may not go
 * on with it at once: its row's cap is held by another run, the quota is out, the coding agent is
 * not ready. So the 👀 is put at a later look, the first that finds the run working on it (or
 * ended since), or a run started for the thread; and while something handed is not taken, every
 * look reads GitHub whole, and hands it again, until it is.
 *
 * OpenAgent acts on GitHub only as an agent's account, never as a person's: a 👀 is put as the
 * account of the run the thread is handed to, the one its record names, and for a new run the
 * account it will work as. Only reading may be done as any of OpenAgent's accounts (`gh`).
 *
 * A thread's run is the run that last worked on it: one started for it, or, on a pull request, one
 * whose branch is the request's, as the run's record keeps it, whoever opened the request, the
 * run's agent with any tool or a person, and whether the run could tell its pull request or not.
 * The request's branch is on the project's repository, or on the fork this machine pushes to (an
 * account that cannot write to the project pushes there); another fork's is someone else's. A
 * session with no project that worked on a copy of the project (its record copied into the
 * project's data) is the run of each request its record names as its copies' (`copyPrs`): its own
 * branch is its copy's, which its record does not keep.
 * Only a thread whose run is this machine's: only this machine holds that run's conversation, and
 * a thread another machine's run works on is that run's.
 *
 * Each thing is a run's once ({@link Given}): the look keeps, in its cache, what it queued to each
 * run and what each took of what it handed, from the time its window began. New, for a run, is what
 * came since then that it was not given: so nothing wakes it twice, a red check it chose to leave
 * included, nothing removed from its queue comes back, and what lands after a hand and before the
 * turn it woke began is queued to that turn. A run nothing was given yet counts from its last turn's
 * start, as its record says (`turnStartedAt`): what came before, that turn's prompt had, or the run
 * saw as it began, or left. One whose record is from before the runner kept that time counts from
 * its start while it works, from its end once it ended, as one whose agent never started does. The
 * cache lost, a run counts from its last turn's start again. For a thread no run is on, new is
 * after the row was switched on on this machine (`--since`): a call made before starts nothing.
 * Without `--since`, no run is started.
 *
 * On a machine shared by a team (Team mode), a run started for a thread works as the agent account
 * of the person who called the agent (the last call's writer): the one they added in Permissions,
 * the one they picked for their runs when they added several. Someone not on the team, or with no
 * account of their own here, starts no run, and nothing is put on the thread: there is no agent
 * account of theirs to say it with. A run continued for a thread goes on as the account it worked
 * as. Off, a run works as the account runs use.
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
 * All that is new for an ended run is handed to it in one wake.
 *
 * One GitHub call a look, whatever the number of threads. A look can be every few seconds (a row's
 * `check-every`), so it first asks GitHub whether any issue or comment of the repository changed,
 * by the answer it last had (its ETag): "not modified" is free, and then nothing is read. Reviews
 * with no line comments, red checks and conflicts have no such question, so the whole read is made
 * at least once a minute anyway, and at every look while something handed is not taken. What the
 * questions last answered, when the last whole read was, what was handed and what each run was
 * given are a cache in the clone's own `.git` folder.
 */

/** How long a whole read holds when nothing changed: reviews, checks and conflicts are seen at least this often. */
export const WHOLE_READ_EVERY_MS = 60_000

/** The cheap questions: did an issue or a pull request change, a conversation's comment, a comment on a line. */
const CHANGED = {
  threads: 'repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1',
  comments: 'repos/{owner}/{repo}/issues/comments?sort=updated&direction=desc&per_page=1',
  lineComments: 'repos/{owner}/{repo}/pulls/comments?sort=updated&direction=desc&per_page=1',
} as const

/** What the cheap questions last answered, by their ETags, when the last whole read was, what it handed, and what each run was given. */
interface Looked {
  etags: Partial<Record<keyof typeof CHANGED, string>>
  wholeAt?: number
  handed?: Handed[]
  given?: Given[]
}

/**
 * What a look handed for a run to go on with, and when: the run, or what a new run is for; the words
 * among it, by GitHub's ids, that get 👀 once it is taken, and the account that puts them (none: the
 * account runs use, as a run with no account of its own works as).
 */
interface Handed {
  run?: string
  for?: string
  seen: string[]
  as?: string
  at: number
  /** What a run is given by it once it is taken ({@link Given}), and from when its window counts. */
  keys?: string[]
  since?: string
}

/** The open issues, and the open pull requests, one GitHub call reads, newest change first. */
export const REPLIES_LIMIT = 50

/** The authors whose words count: those who can write to the repository. */
const MAINTAINERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

/** What an agent puts on what it posts. */
const AGENT_MARK = '🤖'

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
            comments(first: 30) { nodes { ${WORDS} path line replyTo { id } } }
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

/**
 * One thing that came on a thread: as a run is told it, `line`; as a working run has it queued,
 * `short`, one line, with where it is, `url`; and the words it is when a person's, by GitHub's id,
 * for their 👀.
 */
interface Came {
  at: string
  line: string
  short: string
  url?: string
  seen?: string
  /** A person's words alone. */
  body?: string
  /** A line comment's thread, by the id of the comment that began it: an answer there is one to it. */
  root?: string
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
  /** Everyone's words there, an agent's too, as {@link answered} reads them: who wrote, when, what, and in which line comment's thread. */
  written: Written[]
}

/** Words written on a thread, by anyone. */
interface Written {
  by: string
  at: string
  body: string
  root?: string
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
  written: Written[]
}

/**
 * Add `node`'s words, written at `at` and said as `line` before them, or as `short` before them on
 * one line, to what a thread's maintainers said: none of anyone else's, or with no time.
 */
function hear(said: Said, node: Node, at: string | undefined, line: string, short: string): void {
  const words = maintainers(node)
  const url = text(node['url'])
  // A line comment's thread: the comment it answers began it, or it began one.
  const root = node['path'] !== undefined ? (text((node['replyTo'] as Node | null | undefined)?.['id']) ?? text(node['id'])) : undefined
  const body = text(node['body'])?.trim()
  if (at && body && author(node) !== undefined) said.written.push({ by: author(node)!, at, body, ...(root !== undefined ? { root } : {}) })
  if (words && at) said[words.call ? 'calls' : 'talk'].push({ at, line: `${line}:\n${words.body}`, short: `${short}: ${words.body}`, body: words.body, ...(url !== undefined ? { url } : {}), ...(root !== undefined ? { root } : {}), ...seen(node), ...by(node) })
}

/** A thread's maintainers' words: its own text when it calls the agent (without a call it is no comment, and on the agent's own pull request the agent's), and its conversation's comments. */
function threadWords(thread: Node & { number: number }): Said {
  const said: Said = { calls: [], talk: [], written: [] }
  if (maintainers(thread)?.call) hear(said, thread, writtenAt(thread, 'createdAt'), `@${login(thread)} opened it (${thread['url']})`, `@${login(thread)} opened #${thread.number}`)
  for (const comment of nodes(thread['comments'])) hear(said, comment, writtenAt(comment, 'createdAt'), `@${login(comment)} commented (${comment['url']})`, `@${login(comment)} on #${thread.number}`)
  return said
}

/** The open issues and pull requests GitHub answered, each with what came on it; one it answered in a shape not known is left out. `fork` is the repository this machine pushes to, when not the project's own. */
export function parseThreads(output: unknown, fork?: string): Thread[] {
  const repository = ((output as Node | null)?.['data'] as Node | null | undefined)?.['repository'] as Node | null | undefined
  const threads: Thread[] = []
  const known = (node: Node): node is Node & { number: number; url: string } => typeof node['number'] === 'number' && typeof node['url'] === 'string'
  for (const issue of nodes(repository?.['issues'])) {
    if (known(issue)) threads.push({ kind: 'issue', number: issue.number, url: issue.url, title: text(issue['title']) ?? '', ...threadWords(issue), broken: [] })
  }
  for (const pr of nodes(repository?.['pullRequests'])) {
    if (!known(pr) || typeof pr['headRefName'] !== 'string' || typeof pr['isCrossRepository'] !== 'boolean') continue
    const said = threadWords(pr)
    for (const review of nodes(pr['reviews'])) {
      const changes = review['state'] === 'CHANGES_REQUESTED'
      hear(said, review, writtenAt(review, 'submittedAt'), `@${login(review)} ${changes ? 'requested changes' : 'reviewed'} (${review['url']})`, `@${login(review)} ${changes ? 'requested changes on' : 'reviewed'} #${pr.number}`)
      // A review's line comments count one by one, each by its own words: a reply in a line comment's thread is one too.
      for (const comment of nodes(review['comments'])) {
        const where = `${comment['path']}${typeof comment['line'] === 'number' ? ` line ${comment['line']}` : ''}`
        hear(said, comment, writtenAt(comment, 'createdAt'), `@${login(comment)} on ${where} (${comment['url']})`, `@${login(comment)} on #${pr.number}, ${where}`)
      }
    }
    const broken: Came[] = []
    const commit = (nodes(pr['commits'])[0]?.['commit'] as Node | undefined)?.['statusCheckRollup'] as Node | null | undefined
    for (const check of nodes(commit?.['contexts'])) {
      const run = check['__typename'] === 'CheckRun'
      const ending = String(run ? check['conclusion'] : check['state'])
      const at = text(run ? check['completedAt'] : check['createdAt'])
      const name = run ? check['name'] : check['context']
      const url = text(run ? check['detailsUrl'] : check['targetUrl'])
      if (at && RED.has(ending)) broken.push({ at, line: `The check "${name}" failed (${url ?? 'no link'}).`, short: `The check "${name}" failed on #${pr.number}.`, ...(url !== undefined ? { url } : {}) })
    }
    const base = pr['baseRef'] as Node | null | undefined
    const moved = text((base?.['target'] as Node | null | undefined)?.['committedDate'])
    if (pr['mergeable'] === 'CONFLICTING' && moved) broken.push({ at: moved, line: `It conflicts with ${base?.['name']}, which moved since.`, short: `#${pr.number} conflicts with ${base?.['name']}, which moved since.`, url: pr.url })
    const head = text((pr['headRepository'] as Node | null | undefined)?.['nameWithOwner'])
    const another = pr['isCrossRepository'] === true && (fork === undefined || head?.toLowerCase() !== fork.toLowerCase())
    threads.push({ kind: 'pull request', number: pr.number, url: pr.url, title: text(pr['title']) ?? '', ...(another ? { fork: true as const } : { branch: pr['headRefName'] }), ...said, broken })
  }
  return threads
}

/**
 * What the scheduler is told for a thread: the run to continue, or what a new run is for, the
 * branch it works on, and on a machine shared by a team the GitHub account it works as, with the words.
 */
export type Told = { run: string; text: string } | { for: string; branch?: string; gitAccount?: string; text: string }

/**
 * The same, and the words among it, by GitHub's ids, for their 👀 (a red check or a conflict is
 * none), with the account that puts it: a continued run's own. A new run's, who called last. For a
 * run, what it is given, by {@link keyOf}, and from when its window of what is new counts. `queue`:
 * the run works, and its words are queued to it for after its turn, never told the scheduler.
 */
export type Answer = Told & { seen: string[]; by?: string; as?: string; keys?: string[]; since?: string; queue?: true; parts?: QueuedPart[] }

/**
 * What a run was given of what came on its threads, as the look keeps it in its cache: from `since`
 * on, the things of `keys` ({@link keyOf}), each queued to it while it worked or handed to it and
 * taken. What came since that is not among them is new for it: also what came as it ended and
 * before its next turn began, which no look had handed yet.
 */
export interface Given {
  run: string
  since: string
  keys: string[]
  /** Of them, the ones taken out of its queue since, as answered by its account or gone: each once. */
  dropped?: string[]
}

/** A thing that came, as a run is given it once: a person's words by GitHub's id, a red check or a conflict by what it says; an edit, written anew, is new. */
const keyOf = (came: Came): string => `${came.seen ?? came.line}@${came.at}`

/** A run as a thread's: its branch, what it was started for, the requests of its copies of the project, whether it still works, when its last turn began and when it ended, its machine, the GitHub account it worked as. */
interface Ran {
  id: string
  branch?: string
  for?: string
  copyPrs: string[]
  running: boolean
  startedAt: string
  turnStartedAt?: string
  endedAt?: string
  host?: string
  as?: string
}

function ran(card: RunCard): Ran {
  const started = card.caller?.['for']
  const host = card.caller?.['host']
  const as = card.caller?.['gitAccount']
  const copyPrs = card.caller?.['copyPrs']
  return {
    id: card.id,
    copyPrs: Array.isArray(copyPrs) ? copyPrs.flatMap(pr => (typeof pr?.url === 'string' ? [pr.url as string] : [])) : [],
    ...(card.branch !== undefined ? { branch: card.branch } : {}),
    ...(typeof started === 'string' ? { for: started } : {}),
    running: card.status === 'running',
    startedAt: card.startedAt,
    ...(card.turnStartedAt !== undefined ? { turnStartedAt: card.turnStartedAt } : {}),
    ...(card.endedAt !== undefined ? { endedAt: card.endedAt } : {}),
    ...(typeof host === 'string' ? { host } : {}),
    ...(typeof as === 'string' ? { as } : {}),
  }
}

/** Oldest first, and only what came after `since`. ISO times compare as text only in one shape: GitHub's have no fraction, a record's do. */
const cameAfter = (came: Came[], since: string): Came[] => came.filter(c => Date.parse(c.at) > Date.parse(since)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

const told = (head: string, came: Came[]): { text: string; seen: string[] } => ({ text: [head, ...came.map(c => `- ${c.line}`)].join('\n'), seen: came.flatMap(c => (c.seen !== undefined ? [c.seen] : [])) })

/** One thing queued to a working run, on one line, its link on the next: the agent answers there. */
const queued = (came: Came): string => (came.url !== undefined ? `${came.short}\n${came.url}` : came.short)

/** The line a working run's queued GitHub message ends on: while it worked, it may have answered some of it on its own. */
export const ANSWER_ONLY_NEW = 'Answer only what you have not answered yet.'

/**
 * Whether the account `account` answered `came` after it was written: in a line comment's own thread;
 * elsewhere, GitHub keeping no thread, with words that link to it or quote it.
 */
function answered(came: Came, written: readonly Written[], account: string): boolean {
  return written.some(w => w.by.toLowerCase() === account.toLowerCase() && Date.parse(w.at) > Date.parse(came.at) && (came.root !== undefined ? w.root === came.root : (came.url !== undefined && w.body.includes(came.url)) || quotes(w.body, came.body)))
}

/** Whether `body` quotes the start of `said` in a `>` line. */
function quotes(body: string, said: string | undefined): boolean {
  const start = said?.split('\n')[0]?.trim().slice(0, 40)
  if (!start) return false
  const quoted = body.split('\n').flatMap(line => (/^\s*>/.test(line) ? [line.replace(/^\s*>\s?/, '')] : [])).join(' ')
  return quoted.includes(start)
}

/** The GitHub id a key names: none for a red check's or a conflict's, which are said by their words. */
function idOf(key: string): string | undefined {
  const id = key.slice(0, key.lastIndexOf('@'))
  return id !== '' && !/\s/.test(id) ? id : undefined
}

/**
 * Of `keys`, things given a run, those that no longer ask it anything: one its account (`account`)
 * answered since; one written anew, whose new words are a thing of their own; and one gone from
 * GitHub, deleted, as `gone` says of the ids the read had none of (a read holds a thread's newest
 * words only). A red check or a conflict stays.
 */
export async function noLongerAsked(threads: readonly Thread[], keys: readonly string[], account: string | undefined, gone: (ids: string[]) => Promise<ReadonlySet<string>>): Promise<string[]> {
  const read = new Map<string, { came: Came; thread: Thread }>()
  for (const thread of threads) for (const came of [...thread.calls, ...thread.talk, ...thread.broken]) read.set(keyOf(came), { came, thread })
  const ids = new Set([...read.values()].flatMap(({ came }) => (came.seen !== undefined ? [came.seen] : [])))
  const drop: string[] = []
  const missing: { key: string; id: string }[] = []
  for (const key of keys) {
    const found = read.get(key)
    if (found !== undefined) {
      if (account !== undefined && answered(found.came, found.thread.written, account)) drop.push(key)
      continue
    }
    const id = idOf(key)
    if (id === undefined) continue
    if (ids.has(id)) drop.push(key)
    else missing.push({ key, id })
  }
  if (missing.length > 0) {
    const deleted = await gone(missing.map(one => one.id))
    for (const one of missing) if (deleted.has(one.id)) drop.push(one.key)
  }
  return drop
}

/** Which of `ids` GitHub knows no more, asked in one call: it names each it cannot find; any other failure throws. */
export function goneFrom(gh: GhRunner, cwd: string): (ids: string[]) => Promise<ReadonlySet<string>> {
  return async ids => {
    try {
      await gh(['api', 'graphql', '-f', `query=query { nodes(ids: ${JSON.stringify(ids)}) { id } }`], cwd)
      return new Set()
    } catch (err) {
      const named = [...errorMessage(err).matchAll(/global id of '([^']+)'/g)].map(match => match[1]!)
      if (named.length === 0) throw err
      return new Set(named)
    }
  }
}

/**
 * For each thread with something new: its run, when that run is this machine's, and the words it is
 * told, queued for after its turn when it works; or, for a thread no run was ever on, what a new run
 * is for, with the calls made there since `since`. A thread another machine's run works on is left
 * to it. New, for a run, is what came since its window began and it was not given (`given`); with
 * nothing given, since its last turn began, as its record says, for one recorded before the runner
 * kept that time since its start while it works and since its end once it ended.
 */
export function answersFor(threads: Thread[], cards: RunCard[], host: string, since?: string, given: readonly Given[] = []): Answer[] {
  const runs = cards.map(ran)
  const answers: Answer[] = []
  for (const thread of threads) {
    const its = runs.filter(r => r.for === thread.url || r.copyPrs.includes(thread.url) || (thread.branch !== undefined && r.branch === thread.branch))
    const going = its.filter(r => r.running)
    if (going.some(r => r.host !== host)) continue
    const last = going[0] ?? its.filter(r => r.endedAt !== undefined).sort((a, b) => Date.parse(b.endedAt!) - Date.parse(a.endedAt!))[0]
    const name = `${thread.kind} #${thread.number} (${thread.url})`
    if (last === undefined) {
      const came = since !== undefined ? cameAfter(thread.calls, since) : []
      const on = thread.branch !== undefined ? `, on its branch ${thread.branch}` : thread.fork ? ', from a fork: you are not on its branch, and cannot push to it' : ''
      const writer = came.at(-1)?.by
      if (came.length > 0) answers.push({ for: thread.url, ...(thread.branch !== undefined ? { branch: thread.branch } : {}), ...told(`You are called on ${name}, "${thread.title}"${on}:`, came), ...(writer !== undefined ? { by: writer } : {}) })
      continue
    }
    if (last.host !== host) continue
    // The agent's own pull request: its run made the branch, and no run was started for the request. Every word of a
    // maintainer's wakes it there, as a person answers every review of their own pull request; elsewhere only a call.
    const own = thread.kind === 'pull request' && !its.some(r => r.for === thread.url)
    const had = given.find(g => g.run === last.id)
    // Since its window began, not since it ended: what came while it worked, it may not have seen.
    const from = had?.since ?? last.turnStartedAt ?? (last.running ? last.startedAt : last.endedAt!)
    // Not what its account answered already: it read the thread on its own while it worked, say.
    const came = cameAfter([...thread.calls, ...(own ? [...thread.talk, ...thread.broken] : [])], from).filter(c => !had?.keys.includes(keyOf(c)) && !(last.as !== undefined && answered(c, thread.written, last.as)))
    if (came.length === 0) continue
    const of = { keys: came.map(keyOf), since: from, ...(last.as !== undefined ? { as: last.as } : {}) }
    const parts = came.map(c => ({ key: keyOf(c), text: queued(c) }))
    if (last.running) answers.push({ run: last.id, text: [...parts.map(part => part.text), ANSWER_ONLY_NEW].join('\n\n'), parts, seen: came.flatMap(c => (c.seen !== undefined ? [c.seen] : [])), ...of, queue: true })
    else answers.push({ run: last.id, ...told(`On ${own ? `your ${name}` : name}, since your last turn began:`, came), ...of })
  }
  return answers
}

/** `given` with `keys` given to `run` too, its window from `since` when it had none. */
function give(given: Given[], run: string, since: string, keys: readonly string[]): Given[] {
  const had = given.find(g => g.run === run)
  if (had === undefined) return [...given, { run, since, keys: [...keys] }]
  return given.map(g => (g === had ? { ...g, keys: [...new Set([...g.keys, ...keys])] } : g))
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
  const handed = Array.isArray(read.handed) ? read.handed.filter(isHanded) : []
  const given = Array.isArray(read.given) ? read.given.filter(isGiven) : []
  return {
    etags: typeof read.etags === 'object' && read.etags !== null ? read.etags : {},
    ...(typeof read.wholeAt === 'number' ? { wholeAt: read.wholeAt } : {}),
    ...(handed.length > 0 ? { handed } : {}),
    ...(given.length > 0 ? { given } : {}),
  }
}

function isGiven(value: unknown): value is Given {
  const g = value as Partial<Given> | null
  return (
    typeof g === 'object' && g !== null && typeof g.run === 'string' && typeof g.since === 'string' && Array.isArray(g.keys) && g.keys.every(key => typeof key === 'string') && (g.dropped === undefined || (Array.isArray(g.dropped) && g.dropped.every(key => typeof key === 'string')))
  )
}

function isHanded(value: unknown): value is Handed {
  const h = value as Partial<Handed> | null
  return (
    typeof h === 'object' && h !== null && (typeof h.run === 'string' || typeof h.for === 'string') && Array.isArray(h.seen) && h.seen.every(id => typeof id === 'string') && typeof h.at === 'number' && (h.as === undefined || typeof h.as === 'string') &&
    (h.keys === undefined || (Array.isArray(h.keys) && h.keys.every(key => typeof key === 'string'))) && (h.since === undefined || typeof h.since === 'string')
  )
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
 * Whether what a look handed was taken: the run it named goes on with it, or went on and ended since;
 * or a run was started for the thread it named.
 */
function taken(handed: Handed, cards: RunCard[]): boolean {
  if (handed.for !== undefined) return cards.some(card => card.caller?.['for'] === handed.for)
  const card = cards.find(one => one.id === handed.run)
  return card !== undefined && (card.status === 'running' || (card.endedAt !== undefined && Date.parse(card.endedAt) > handed.at))
}

/** Put 👀 on the words of `ids`, as the account `as` acts (none: the account runs use), in one call; one that cannot be put is left. */
async function markSeen(repo: string, ids: string[], as: string | undefined, actAs: (login: string | undefined) => Promise<GhRunner>): Promise<void> {
  if (ids.length === 0) return
  await actAs(as)
    .then(gh => gh(seenArgs(ids), repo))
    .catch(() => undefined)
}

/** The message a working run is queued: for after its turn, one of GitHub's group, which the next of them joins while it waits. */
export const GITHUB_GROUP = 'github'

/**
 * What came on the project's open issues and pull requests for this machine's agents, as a
 * scheduler's row reads it; with `since`, the threads no run is on where someone called the agent
 * since then too. What an earlier look handed and a run has taken since gets its 👀 first, each as
 * its run's account (`actAs`: `gh` acting as one of OpenAgent's accounts, none for the account runs
 * use). What came for a run that works is not told the scheduler: it is queued to the run at once
 * (`queue`), for after its turn, and gets its 👀 as it is. Throws when GitHub cannot answer.
 */
export async function listReplies(
  repo: string,
  deps: {
    gh?: GhRunner
    actAs?: (login: string | undefined) => Promise<GhRunner>
    git?: GitRunner
    host?: string
    runs?: () => Promise<RunCard[]>
    now?: () => number
    cache?: string
    since?: string
    calledAs?: (writer: string) => Promise<CalledAs | undefined>
    /** Queue a message to a run while it works: whether it has it. */
    queue?: (run: RunCard, message: Extract<InboxLine, { kind: 'message' }> & { id: string; later: true }) => Promise<boolean>
    /** Take parts, by their keys, out of the message of a group queued to a run. */
    drop?: (run: RunCard, group: string, keys: readonly string[]) => Promise<void>
    /** Which of these GitHub ids GitHub knows no more. */
    gone?: (ids: string[]) => Promise<ReadonlySet<string>>
  } = {},
): Promise<Told[]> {
  // The project's runs, and the sessions with no project that worked on a copy of it, whose folders are in the sessions home.
  const copies = new Set<string>()
  const cards = await (deps.runs ?? (async () => [...(await listRuns(repo)), ...(await listCopiedSessions(repo)).map(card => (copies.add(card.id), card))]))()
  const placeOf = (run: RunCard): string => (copies.has(run.id) ? sessionsHome() : repo)
  const queue = deps.queue ?? ((run, message) => queueWhileWorking(placeOf(run), run.id, message))
  const drop = deps.drop ?? ((run, group, keys) => dropQueuedParts(placeOf(run), run.id, group, keys))
  const host = deps.host ?? hostname()
  const gh = deps.gh ?? nodeGhRunner()
  const actAs = deps.actAs ?? (async () => gh)
  const now = (deps.now ?? Date.now)()
  const cache = deps.cache ?? (await lookedPath(repo))
  const looked = await readLooked(cache)
  // What was handed and is taken now gets its 👀, and is the run's; what is not taken yet is read again below, and handed again.
  // What was given a run no record names any more is forgotten.
  const waiting: Handed[] = []
  let given = (looked.given ?? []).filter(g => cards.some(card => card.id === g.run))
  for (const handed of looked.handed ?? []) {
    if (!taken(handed, cards)) {
      waiting.push(handed)
      continue
    }
    await markSeen(repo, handed.seen, handed.as, actAs)
    if (handed.run !== undefined && handed.keys !== undefined && handed.since !== undefined) given = give(given, handed.run, handed.since, handed.keys)
  }
  const kept = { ...(given.length > 0 ? { given } : {}) }
  // Nothing to resume or queue to, no thread to start for and nothing waiting asks GitHub nothing.
  if (deps.since === undefined && waiting.length === 0 && !cards.some(card => card.caller?.['host'] === host && (card.endedAt !== undefined || card.status === 'running'))) {
    if (looked.handed !== undefined || looked.given !== undefined) await writeLooked(cache, { etags: looked.etags, ...(looked.wholeAt !== undefined ? { wholeAt: looked.wholeAt } : {}), ...kept })
    return []
  }
  const etags: Looked['etags'] = {}
  let changed = false
  for (const what of Object.keys(CHANGED) as (keyof typeof CHANGED)[]) {
    const asked = await changedSince(gh, repo, CHANGED[what], looked.etags[what])
    if (asked.etag !== undefined) etags[what] = asked.etag
    changed ||= asked.changed
  }
  if (!changed && waiting.length === 0 && looked.wholeAt !== undefined && now - looked.wholeAt < WHOLE_READ_EVERY_MS) {
    if (looked.handed !== undefined || looked.given !== undefined) await writeLooked(cache, { etags, wholeAt: looked.wholeAt, ...kept })
    return []
  }
  const read = await gh(repliesArgs(), repo)
  const threads = parseThreads(JSON.parse(read) as unknown, await pushFork(repo, deps.git))
  // What a working run has queued and its account answered since, or that is gone from GitHub, is taken out of its queue, once.
  for (const had of given) {
    const card = cards.find(one => one.id === had.run && one.status === 'running' && one.caller?.['host'] === host)
    const keys = had.keys.filter(key => !had.dropped?.includes(key))
    if (card === undefined || keys.length === 0) continue
    const account = card.caller?.['gitAccount']
    const gone = await noLongerAsked(threads, keys, typeof account === 'string' ? account : undefined, deps.gone ?? goneFrom(gh, repo)).catch((): string[] => [])
    if (gone.length === 0 || !(await drop(card, GITHUB_GROUP, gone).then(() => true, () => false))) continue
    given = given.map(g => (g === had ? { ...g, dropped: [...(g.dropped ?? []), ...gone] } : g))
  }
  const found = answersFor(threads, cards, host, deps.since, given)
  // A working run has its words queued, each thing once: one that ended as they came is handed them at the next look, as an ended run is.
  for (const answer of found) {
    if (!answer.queue || !('run' in answer)) continue
    const card = cards.find(one => one.id === answer.run)
    const message = { kind: 'message' as const, text: answer.text, id: `github-${randomUUID()}`, later: true as const, group: GITHUB_GROUP, ...(answer.parts !== undefined ? { parts: answer.parts } : {}), note: ANSWER_ONLY_NEW }
    if (card === undefined || !(await queue(card, message).catch(() => false))) continue
    given = give(given, answer.run, answer.since!, answer.keys ?? [])
    await markSeen(repo, answer.seen, answer.as, actAs)
  }
  const answers = await asCallers(
    found.filter(answer => !answer.queue),
    deps.calledAs ?? (writer => calledAs(writer)),
  )
  const handed = answers.map((a): Handed => ({ ...('run' in a ? { run: a.run } : { for: a.for }), seen: a.seen, ...(a.as !== undefined ? { as: a.as } : {}), at: now, ...(a.keys !== undefined ? { keys: a.keys } : {}), ...(a.since !== undefined ? { since: a.since } : {}) }))
  await writeLooked(cache, { etags, wholeAt: now, ...(handed.length > 0 ? { handed } : {}), ...(given.length > 0 ? { given } : {}) })
  return answers.map(({ seen: _seen, by: _by, as: _as, keys: _keys, since: _since, queue: _queue, parts: _parts, ...answer }) => answer)
}

/**
 * Each new run as the account of the person who called, on a machine shared by a team, its 👀 put
 * as that account too; a call that can start none is left out, and nothing is put on its thread:
 * the caller has no agent account here to say it with, and OpenAgent never acts as a person's.
 */
async function asCallers(answers: Answer[], as: (writer: string) => Promise<CalledAs | undefined>): Promise<Answer[]> {
  const kept: Answer[] = []
  for (const answer of answers) {
    if (!('for' in answer)) {
      kept.push(answer)
      continue
    }
    // A writer GitHub no longer names is its deleted user's, "ghost": on no team.
    const called = await as(answer.by ?? 'ghost')
    if (called === undefined) kept.push(answer)
    else if (called.ok) kept.push({ ...answer, gitAccount: called.login, as: called.login })
  }
  return kept
}
