import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { workedIn, type AnyDiaryLine, type RunCard } from '@openagt/agent-driver'
import type { InboxLine } from '@openagt/hooks'
import { COMMENT_MARK, type GhRunner } from '@openagt/github'
import { ADDRESSED_TO_OTHERS, AGENT_MARK, CHECK_EVERY_MS, LOST_MS, MAYBE_NOT_FOR_YOU, MISSED_AFTER_MS, REPLY, discussionLine, eyesArgs, named, nodes, prose, readDiscussion, seenArgs, takenElsewhere, toSomeoneElse, unseenArgs, withoutEyes } from './replies.js'
import { allHere, openedBy, openerOf, sessionsLinked } from './opener.js'
import { owe, readOwed, updateOwed } from './owed.js'

/**
 * What people write to OpenAgent's agent accounts on a repository no project of this machine reads,
 * heard as a person hears it, by the account's own GitHub notifications: a ping (#2758: brillout's
 * `@brillout-agent make a PR` on nitedani/slopzero#2, a repository created that day, and nothing
 * happened), and every word on a thread a session of this machine is on (#2770: brillout's line
 * comment "Wrong place" on release-me#59, which a vike-app session opened). The reply check
 * (`replies.ts`) reads only the repository of each project the plugin is on in; this watcher reads,
 * for each agent account this machine holds, as that account, the threads it takes part in that
 * changed since its last look (`GET /notifications?participating=true`: the ones it was pinged on,
 * opened or commented in), and leaves those on a project's repository to that check.
 *
 * Who may call: only this OpenAgent's people (`peopleLogins`: on a team, its owner and members),
 * whatever their access to the repository, naming the account in their prose (`prose`: not in code
 * nor a quote), and only an account that is theirs to call as their check says (`calledAs`).
 * Anyone can create a repository and be its owner, so a maintainer there is no one OpenAgent
 * trusts: anyone else's ping gets nothing, no 👀 and no comment, or a stranger could make the
 * account post anywhere.
 *
 * A call on a thread no session of this machine is on, as that account, gets the account's 👀 and
 * starts a session with no project for the thread (`for`: its address), whoever called's, as the
 * account: it clones the repository into its own folder, pushing to the account's fork when it
 * cannot write there (`github fork`). Not when that account's 👀 is on the call already: another
 * machine holding the account took it. A session that cannot start now (its coding agent not
 * ready), or whose run did not take it (its process refused it), leaves the call unheard, its 👀
 * taken back, and the next look tries again. On a thread the account opened itself, every word of
 * OpenAgent's people starts one, a call or not, so none is dropped for want of its session (#3035);
 * not when a session of another machine is linked there: its own machine hands it them. So it is on
 * a thread the account only wrote on, while it is open (#3037).
 *
 * A thread's session is a run of this machine, in any project or none, that works as the account:
 * the newest one started for the thread, or whose pull request it is (its record's, its copies'),
 * or whose link the account's pull request or a comment of its there carries (`github open`,
 * `github comment`), or, for a thread the account opened that none of these names, the one whose
 * log names it first as it was opened (`opener.ts`; #3033: `gh pr create` from a clone in `/tmp` is
 * on no record). Every word of
 * OpenAgent's people there reaches it, as `replies.ts` hands a project's run its callers' next words:
 * at once while it works, a resume once it ended, in its own project, going on with this plugin
 * wherever that is switched off. Each gets the account's 👀 once the session has it, and is owed:
 * the 👀 says an agent was prompted, and whether to answer is the agent's (#2770). Words that do not
 * call it may be people talking to each other: the run is told it may leave them, clearing them.
 * Those that begin with @ and a person are for that person, as `replies.ts` has it: context for the
 * session, owed nothing, though they get their 👀. They resume no ended one, but are kept for what does.
 *
 * Issues, pull requests and discussions: their conversation, a pull request's reviews and line
 * comments, and the replies to a discussion's comments (#2909: brillout's call in the first message of
 * a discussion got nothing). New is what was written since the look before (a little before, for clocks that differ),
 * and each word is heard once: what was heard is kept by GitHub's id, never by the notification's
 * read state, which a person reading the account's inbox changes (#2758's was read already).
 *
 * Every five minutes, a second check asks GitHub which of the last day's words there have no 👀,
 * whatever was kept as heard, and hands them over, or says in the log why they reach no agent
 * ({@link checkAs}, #3037), as `missed.ts` does for a project's repository.
 */

/** How often a look is made: GitHub's own poll interval for notifications. */
export const LOOK_EVERY_MS = 60_000

/** How far before the look before the next look reads: GitHub's clock and this one's may differ. */
const SLACK_MS = 2 * 60_000

/** The most ids of heard words kept per account: the newest. */
const HEARD_KEPT = 1000

/** What one look found new on one thread, the words of OpenAgent's people there. */
interface Word {
  /** GitHub's node id: what the 👀 goes on, and what it is heard by. */
  id: string
  by: string
  body: string
  at: string
  url: string
  /** It names the account in its prose. */
  call: boolean
  /** It is the thread's own text, which opened it. */
  opened?: true
  /** A pull request's review, its text. */
  review?: true
  /** A line comment, on a file and a line of a pull request. */
  line?: { path: string; line?: number }
}

/** A thread as the watcher acts on it. */
interface Heard {
  repo: string
  number: number
  url: string
  kind: 'issue' | 'pull request' | 'discussion'
}

/** A text the account wrote on a thread with OpenAgent, and when. */
interface Own {
  body: string
  at: string
}

/** A thread read: where it is, its words as GitHub's REST API has them, each with what it is, and the account's own comments there. */
interface Read {
  on: Heard
  words: [Node, Partial<Word>][]
  /** A thread the account opened itself: when, and its addresses. */
  opened?: { at: string; addresses: string[] }
  /** Closed or merged. */
  over: boolean
  /** What the account wrote there with OpenAgent, its own thread's text and its comments: asked only for a thread with new words. */
  own: () => Promise<Own[]>
}

/** A session to start for a thread: the run's words, and whose it is. */
export interface UnheardStart {
  /** The thread's address: the run is started for it. */
  for: string
  /** The account the call named, the one the session works as. */
  account: string
  /** Whose call it is, by GitHub login: the session is theirs. */
  by: string
  prompt: string
  attached: string
}

/** What the watcher keeps, per account, in the sessions home. */
interface Kept {
  accounts: Record<string, KeptAccount>
}

interface KeptAccount {
  since: string
  heard: string[]
  /** The second check's own ({@link checkAs}): from when on it answers for words, when it last looked, the words it left for good, by GitHub's ids, and the threads with none left to judge, each by when it last changed. */
  check?: { from: string; at: string; left: string[]; settled: Record<string, string> }
  /** The words written to a person on an ended session's thread, by the thread's address: context its next resume brings. */
  context?: Record<string, Word[]>
}

/** A run of this machine with where it is kept: its project's folder, or the sessions home. */
export interface PlacedRun {
  card: RunCard
  home: string
}

/** The watcher's hands: GitHub as each account, this machine's runs, and starting and waking them. */
export interface UnheardDeps {
  /** OpenAgent's accounts this machine holds, by login: one of its people's own among them is a person's, and is left. */
  agents: () => readonly string[]
  /** The logins of this OpenAgent's people: only their words count. */
  people: () => Promise<readonly string[]>
  /** The repositories, `owner/name`, that a project of this machine reads for replies: left to that check. */
  covered: () => Promise<readonly string[]>
  /** `gh` as the account `login`. */
  ghAs: (login: string) => Promise<GhRunner>
  /** The account the call of `writer` naming `named` works as, on a team the caller's to call; none when it is not theirs. */
  calledAs: (writer: string, named: string) => Promise<string | undefined>
  /** Every run of this machine, of every project and none, as its record stands. */
  runs: () => Promise<PlacedRun[]>
  /** The account runs use, which a run whose record names none worked as. */
  runsAs?: () => string | undefined
  /** A run's log as it stands, every line. */
  diary: (run: PlacedRun) => Promise<readonly AnyDiaryLine[]>
  /** Where this machine's dashboard is, as a link to one of its sessions opens. */
  dashboard: () => Promise<string>
  /** This machine's name, as a run's record names where it ran. */
  host: string
  /** Why a session as `account` cannot start now, in words; nothing when it can. */
  notReady: (account: string) => Promise<string | undefined>
  /** Start the session: resolves once its run took it, throws when it did not. */
  start: (start: UnheardStart) => Promise<void>
  /** Hand a message to a run while it works: whether it has it. */
  hand: (run: PlacedRun, message: Extract<InboxLine, { kind: 'message' }> & { id: string }) => Promise<boolean>
  /** Resume an ended run where it is kept with `text`, for `by`: whether its run took it (a run still held by a process does not); throws when its process refused it. */
  resume: (run: PlacedRun, text: string, by: string | undefined) => Promise<boolean>
  /** Where a run keeps what it owes; and where what a run started for a thread, as an account, will owe waits. */
  owed: (run: PlacedRun) => string
  owedFor: (thread: string, account: string) => string
  /** Where the watcher keeps what it heard. */
  keptAt: string
  now?: () => number
  log?: (line: string) => void
}

/** Why a thread's session is looked for and not found: the account opened it, or wrote on it. */
type Lost = 'opened' | 'wrote'

/**
 * The ask of a session started for a call on a repository that is no project here, or, `lost`, for
 * what was written on a thread the account opened there, or wrote on, whose session is not found: its
 * words come attached.
 */
export function unheardPrompt(heard: Pick<Heard, 'repo' | 'number' | 'url' | 'kind'>, by: string, account: string, lost?: Lost): string {
  const view = heard.kind === 'pull request' ? 'gh pr view' : 'gh issue view'
  // GitHub's command line has no view of a discussion: its API answers it.
  const read =
    heard.kind === 'discussion'
      ? `\`gh api repos/${heard.repo}/discussions/${heard.number} --jq '{title, user: .user.login, body}'\` for its text and \`gh api --paginate repos/${heard.repo}/discussions/${heard.number}/comments --jq '.[] | {user: .user.login, body, html_url, parent_id}'\` for its comments and their replies, a reply's \`parent_id\` the comment it replies to`
      : `\`${view} ${heard.number} -R ${heard.repo}\` for its text and \`${view} ${heard.number} -R ${heard.repo} --comments\` for its discussion${heard.kind === 'pull request' ? `, and \`gh pr diff ${heard.number} -R ${heard.repo}\`` : ''}`
  const post =
    heard.kind === 'discussion'
      ? `${discussionLine(heard.number)} Run it inside your clone, never post with \`gh\`, and post a new comment each time.`
      : `Post on the ${heard.kind} only with \`github comment ${heard.number} --body "<text>"\`, run inside your clone, never with \`gh\`, each time a new comment; a line comment is answered in its own thread (\`--reply-to <its address>\`).`
  const why = lost
    ? `@${by} wrote on GitHub, on ${lost === 'opened' ? 'your' : 'the'} ${heard.kind} ${heard.repo}#${heard.number} (${heard.url}), on a repository that is no project here. You, @${account}, ${lost === 'opened' ? 'opened it' : 'wrote there'}, in a session that is not found: you take over its work.`
    : `@${by} called you, @${account}, on GitHub, on ${heard.repo}#${heard.number} (${heard.url}), a repository that is no project here.`
  const asked = lost ? 'Then do what each comment asks, or answer it.' : 'Then do what the call asks.'
  const work = lost === 'opened' && heard.kind === 'pull request'
    ? `${asked} For work on the code, clone the repository into your session's folder (\`gh repo clone ${heard.repo}\`) and work there, on the pull request's branch (\`gh pr checkout ${heard.number}\`); once it is merged or closed, on a new branch, in a new pull request opened with \`github open\`. Push with \`branches push\`; a push refused for want of permission: \`github fork\`, then push again.`
    : `${asked} For work on the code, clone the repository into your session's folder (\`gh repo clone ${heard.repo}\`) and work there${heard.kind === 'pull request' ? `, on the pull request's branch (\`gh pr checkout ${heard.number}\`) when the call is about changing it` : ', on a branch of your own'}. Push with \`branches push\`; a push refused for want of permission: \`github fork\`, then push again. Open a pull request with \`github open\`${heard.kind === 'discussion' ? '' : `, its body with \`Closes #${heard.number}\` when it fixes this issue`}.`
  return [
    `${why} Their words are below. Nobody will answer you in this session: never ask, decide yourself.`,
    '',
    `First read the whole ${heard.kind} again: ${read}. Look at every image in it.`,
    '',
    work,
    '',
    `${post} Put 🚀 on ${lost ? 'each comment you answer or act on' : 'the call'} before you start: \`github-auto-reply working <its address>\`. It says you are on it: post no comment that only says so. When you are done, answer there: what you did, or why you did not.`,
  ].join('\n')
}

/** Where on the thread a word is, for a line comment: its file and line. */
const onLine = (word: Word): string => (word.line !== undefined ? `${word.line.path}${word.line.line !== undefined ? ` line ${word.line.line}` : ''}` : '')

/** A word as a run is told it: who, where, and what. */
const wordLine = (word: Word, heard: Heard): string => {
  const what = word.opened ? 'opened' : word.review ? 'reviewed' : word.line !== undefined ? `commented on ${onLine(word)} of` : 'commented on'
  return `- @${word.by} ${what} ${heard.repo}#${heard.number} (${word.url}):\n${word.body}`
}

/** A word on one line, as a run's owed list shows it. */
const said = (word: Word, heard: Heard): string => `@${word.by} on ${heard.repo}#${heard.number}${word.line !== undefined ? `, ${onLine(word)}` : ''}: ${word.body.replace(/\s+/g, ' ').trim()}`

/** The pull requests a run's record names as its own: the one it opened, the ones before it, its copies'. */
const prsOf = (card: RunCard): string[] => {
  const urls = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(pr => (typeof pr?.url === 'string' ? [pr.url as string] : [])) : [])
  return [...(card.pr !== undefined ? [card.pr.url] : []), ...urls(card.caller?.['earlierPrs']), ...urls(card.caller?.['copyPrs'])].map(url => url.toLowerCase())
}

/** Whether a run was started for the thread at `url`, or its pull request is it. */
const isFor = (card: RunCard, url: string): boolean => (typeof card.caller?.['for'] === 'string' && card.caller['for'].toLowerCase() === url.toLowerCase()) || prsOf(card).includes(url.toLowerCase())

const sameLogin = (a: unknown, b: unknown): boolean => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

type Node = Record<string, unknown>
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
const loginOf = (node: Node): string | undefined => text((node['user'] as Node | null | undefined)?.['login'])

/** The issue, pull request or discussion a notification is about. */
interface Subject {
  repo: string
  number: number
  discussion: boolean
}

/** What a notification is about, by its API address; none for anything but an issue, a pull request or a discussion (a release, a commit). */
function subjectOf(notification: Node): Subject | undefined {
  const found = /\/repos\/([^/]+\/[^/]+)\/(issues|pulls|discussions)\/(\d+)$/.exec(text((notification['subject'] as Node | null | undefined)?.['url']) ?? '')
  return found ? { repo: found[1]!, number: Number(found[3]), discussion: found[2] === 'discussions' } : undefined
}

/** The issue or pull request `number` of `repo` as `account` reads it: its text, its comments since `since`, and a pull request's line comments and reviews. */
async function readIssue(gh: GhRunner, account: string, { repo, number }: Subject, since: string): Promise<Read> {
  const thread = JSON.parse(await gh(['api', `repos/${repo}/issues/${number}`], homedir())) as Node
  const read = async (path: string): Promise<Node[]> => {
    const got = JSON.parse(await gh(['api', path], homedir())) as unknown
    return Array.isArray(got) ? (got as Node[]) : []
  }
  const pull = thread['pull_request'] !== undefined
  const [comments, lines, reviews] = await Promise.all([
    read(`repos/${repo}/issues/${number}/comments?per_page=100&since=${since}`),
    pull ? read(`repos/${repo}/pulls/${number}/comments?per_page=100&since=${since}`) : [],
    pull ? read(`repos/${repo}/pulls/${number}/reviews?per_page=100`) : [],
  ])
  const url = text(thread['html_url']) ?? `https://github.com/${repo}/issues/${number}`
  return {
    on: { repo, number, url, kind: pull ? 'pull request' : 'issue' },
    ...openedAs(account, thread, [url]),
    over: thread['state'] === 'closed',
    words: [
      [thread, { opened: true }],
      ...comments.map((node): [Node, Partial<Word>] => [node, {}]),
      ...lines.map((node): [Node, Partial<Word>] => [node, { line: { path: text(node['path']) ?? '', ...(typeof (node['line'] ?? node['original_line']) === 'number' ? { line: (node['line'] ?? node['original_line']) as number } : {}) } }]),
      // A review's line comments are words of their own; a review's text, when it has one.
      ...reviews.map((node): [Node, Partial<Word>] => [{ ...node, created_at: node['submitted_at'] }, { review: true }]),
    ],
    own: async () => [...ownText(account, thread), ...commentsBy(account, [...comments, ...(await read(`repos/${repo}/issues/${number}/comments?per_page=100`))])],
  }
}

/**
 * The discussion `number` of `repo` as `account` reads it, whole, as a project's are read
 * (`readDiscussion`): its text, its comments and their replies. By the repository's address, as its
 * comments are: GitHub gives an organization's discussion the organization's. None for one GitHub has no more.
 */
async function readTalk(gh: GhRunner, account: string, { repo, number }: Subject): Promise<Read | undefined> {
  const discussion = await readDiscussion(gh, homedir(), number, repo)
  if (discussion === undefined) return undefined
  const url = `https://github.com/${repo}/discussions/${number}`
  const asRest = (node: Node): Node => ({ node_id: node['id'], user: node['author'], body: node['body'], created_at: node['createdAt'], html_url: node['url'] })
  const comments = nodes(discussion['comments']).flatMap(comment => [comment, ...nodes(comment['replies'])]).map(asRest)
  const thread = { ...asRest(discussion), html_url: url }
  return {
    on: { repo, number, url, kind: 'discussion' },
    ...openedAs(account, thread, [url, text(discussion['url']) ?? url]),
    over: discussion['closed'] === true,
    words: [[thread, { opened: true }], ...comments.map((node): [Node, Partial<Word>] => [node, {}])],
    own: async () => [...ownText(account, thread), ...commentsBy(account, comments)],
  }
}

/** When `account` opened `thread` itself, at `addresses`. */
const openedAs = (account: string, thread: Node, addresses: string[]): Pick<Read, 'opened'> => {
  const at = text(thread['created_at'])
  return at !== undefined && openedBy(account, loginOf(thread), text(thread['body']) ?? '') ? { opened: { at, addresses } } : {}
}

/** The text of `thread`, when `account` opened it itself. */
const ownText = (account: string, thread: Node): Own[] => (openedBy(account, loginOf(thread), text(thread['body']) ?? '') ? [ownOf(thread)] : [])

const ownOf = (node: Node): Own => ({ body: text(node['body']) ?? '', at: text(node['created_at']) ?? '' })

/** The comments `account` wrote with OpenAgent. */
const commentsBy = (account: string, comments: Node[]): Own[] => comments.filter(node => sameLogin(loginOf(node), account)).map(ownOf).filter(({ body }) => body.includes(COMMENT_MARK))

async function readKept(path: string): Promise<Kept> {
  const read = await readFile(path, 'utf8').then(text => JSON.parse(text) as Partial<Kept>, () => ({}) as Partial<Kept>)
  const accounts: Kept['accounts'] = {}
  for (const [login, one] of Object.entries(typeof read.accounts === 'object' && read.accounts !== null ? read.accounts : {})) {
    if (typeof one?.since === 'string' && Array.isArray(one.heard)) accounts[login.toLowerCase()] = { since: one.since, heard: one.heard.filter(id => typeof id === 'string'), ...(typeof one.check === 'object' && one.check !== null ? { check: one.check } : {}), ...(typeof one.context === 'object' && one.context !== null ? { context: one.context } : {}) }
  }
  return { accounts }
}

async function writeKept(path: string, kept: Kept): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const writing = `${path}.${process.pid}-${Date.now()}`
  await writeFile(writing, JSON.stringify(kept))
  await rename(writing, path)
}

/**
 * One look: for each agent account, the threads off this machine's projects that changed since its
 * look before, and what OpenAgent's people wrote there since, heard ({@link hear}); every
 * {@link CHECK_EVERY_MS}, also those still without a 👀 ({@link checkAs}). An
 * account looked at for the first time hears nothing before this look. One account's failure (a
 * token GitHub refuses) leaves the others' look as it is; it is said in the log.
 */
export async function lookUnheard(deps: UnheardDeps): Promise<void> {
  const now = (deps.now ?? Date.now)()
  const log = deps.log ?? (() => {})
  const kept = await readKept(deps.keptAt)
  const people = await deps.people()
  const covered = new Set((await deps.covered()).map(repo => repo.toLowerCase()))
  for (const account of deps.agents().filter(login => !people.some(person => sameLogin(person, login)))) {
    const key = account.toLowerCase()
    const was = kept.accounts[key]
    if (was === undefined) {
      const at = new Date(now).toISOString()
      kept.accounts[key] = { since: at, heard: [], check: { from: at, at, left: [], settled: {} } }
      continue
    }
    try {
      kept.accounts[key] = await lookAs(account, was, { deps, now, people, covered, log })
      // Its own failure leaves what the look heard as it is.
      kept.accounts[key] = await checkAs(account, kept.accounts[key], { deps, now, people, covered, log })
    } catch (err) {
      log(`[github-auto-reply] the notifications of @${account} could not be read: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  await writeKept(deps.keptAt, kept)
}

interface Look {
  deps: UnheardDeps
  now: number
  people: readonly string[]
  covered: ReadonlySet<string>
  log: (line: string) => void
}

/** The threads of `account`'s notifications since `since`, off this machine's projects, each with when it last changed. */
async function threadsSince(gh: GhRunner, since: string, covered: ReadonlySet<string>): Promise<Map<string, Subject & { updatedAt?: string }>> {
  const listed = JSON.parse(await gh(['api', `notifications?all=true&participating=true&per_page=50&since=${since}`], homedir())) as unknown
  const threads = new Map<string, Subject & { updatedAt?: string }>()
  for (const notification of Array.isArray(listed) ? (listed as Node[]) : []) {
    const subject = subjectOf(notification)
    if (subject === undefined || covered.has(subject.repo.toLowerCase())) continue
    const updatedAt = text(notification['updated_at'])
    threads.set(`${subject.repo.toLowerCase()}#${subject.number}`, { ...subject, ...(updatedAt !== undefined ? { updatedAt } : {}) })
  }
  return threads
}

const readAs = (gh: GhRunner, account: string, subject: Subject, since: string): Promise<Read | undefined> => (subject.discussion ? readTalk(gh, account, subject) : readIssue(gh, account, subject, since))

/** The words of OpenAgent's `people` on a thread read as `account`, written after `since`. */
const wordsOf = (read: Read, account: string, people: readonly string[], since: string): Word[] =>
  read.words.flatMap(([node, kind]): Word[] => {
    const id = text(node['node_id'])
    const by = loginOf(node)
    const body = text(node['body'])?.trim()
    const at = text(node['created_at'])
    const url = text(node['html_url'])
    if (id === undefined || by === undefined || body === undefined || at === undefined || url === undefined) return []
    if (Date.parse(at) <= Date.parse(since) || sameLogin(by, account) || body.includes(COMMENT_MARK) || body.includes(AGENT_MARK)) return []
    if (!people.some(person => sameLogin(person, by))) return []
    return [{ id, by, body, at, url, call: named(prose(body), [account]).length > 0, ...kind }]
  })

/** One account's look: what it heard, and from when the next look reads. */
async function lookAs(account: string, was: KeptAccount, { deps, now, people, covered, log }: Look): Promise<KeptAccount> {
  const gh = await deps.ghAs(account)
  const heard = new Set(was.heard)
  const threads = await threadsSince(gh, was.since, covered)
  // The words not heard because their session could not start now are read again at the next look.
  let next = now - SLACK_MS
  const context = { ...was.context }
  const cards = threads.size > 0 ? await deps.runs() : []
  for (const subject of threads.values()) {
    const read = await readAs(gh, account, subject, was.since)
    if (read === undefined) continue
    const { on } = read
    const words = wordsOf(read, account, people, was.since).filter(word => !heard.has(word.id))
    if (words.length === 0) continue
    const { left, kept } = await sessionOf(read, account, cards, deps).then(
      found => hear(account, gh, on, words, context[on.url] ?? [], found, deps, log),
      (err: unknown): Outcome => {
        log(`[github-auto-reply] the session of ${on.url} as @${account} could not be looked for: ${err instanceof Error ? err.message : String(err)}`)
        return { left: words, kept: context[on.url] ?? [] }
      },
    )
    if (kept.length > 0) context[on.url] = kept
    else delete context[on.url]
    for (const word of words) if (!left.includes(word)) heard.add(word.id)
    for (const word of left) next = Math.min(next, Date.parse(word.at) - 1000)
  }
  return { ...was, since: new Date(Math.max(next, Date.parse(was.since))).toISOString(), heard: [...heard].slice(-HEARD_KEPT), context }
}

/**
 * The second check of one account (#3037), every {@link CHECK_EVERY_MS}: the words of OpenAgent's people, over
 * {@link MISSED_AFTER_MS} old and of the last day, on the threads the account takes part in, that have no 👀 on GitHub,
 * whatever the looks kept of them. One a session has (it owes it, or it waits for its next resume), or one written to a
 * person, gets the 👀 GitHub refused then; any other is heard as a look hears it, and the log says it was missed. One that
 * reaches no agent is said in the log with why, once. The words from before its first look are left. A failure is said in
 * the log, and the next check asks again.
 */
async function checkAs(account: string, was: KeptAccount, { deps, now, people, covered, log }: Look): Promise<KeptAccount> {
  const at = new Date(now).toISOString()
  if (was.check === undefined) return { ...was, check: { from: at, at, left: [], settled: {} } }
  if (now - Date.parse(was.check.at) < CHECK_EVERY_MS) return was
  const from = new Date(Math.max(Date.parse(was.check.from), now - LOST_MS)).toISOString()
  const left = new Set(was.check.left)
  const heard = new Set(was.heard)
  const context = { ...was.context }
  const { settled: settledBefore } = was.check
  const settled: Record<string, string> = {}
  try {
    const gh = await deps.ghAs(account)
    const threads = await threadsSince(gh, from, covered)
    let cards: PlacedRun[] | undefined
    const check = async (key: string, subject: Subject & { updatedAt?: string }): Promise<void> => {
      const { updatedAt } = subject
      if (updatedAt !== undefined && settledBefore[key] === updatedAt) {
        settled[key] = updatedAt
        return
      }
      const read = await readAs(gh, account, subject, from)
      if (read === undefined) return
      const { on } = read
      const words = wordsOf(read, account, people, from)
      const old = words.filter(word => Date.parse(word.at) <= now - MISSED_AFTER_MS && !left.has(word.id))
      const eyeless = old.length > 0 ? await withoutEyes(gh, homedir(), old.map(word => word.id)) : new Map<string, string>()
      // What a look could not hand yet, its next one does.
      const missing = old.filter(word => eyeless.has(word.id) && (heard.has(word.id) || Date.parse(word.at) <= Date.parse(was.since)))
      if (missing.length === 0) {
        if (updatedAt !== undefined && eyeless.size === 0 && words.every(word => Date.parse(word.at) <= now - MISSED_AFTER_MS)) settled[key] = updatedAt
        return
      }
      cards ??= await deps.runs()
      const found = await sessionOf(read, account, cards, deps)
      const owed = (await Promise.all([...ofAccount(account, cards, deps).map(deps.owed), deps.owedFor(on.url, account)].map(readOwed))).flat()
      // One written before the account took part is right as it is: no agent was there.
      const own = await read.own()
      const its = found.session !== undefined && isFor(found.session.card, on.url) ? [found.session.card.startedAt] : []
      const partFrom = read.opened !== undefined ? -Infinity : Math.min(...[...own.map(one => one.at), ...its, ...words.filter(word => word.call).map(word => word.at)].map(at => Date.parse(at)))
      const has = (word: Word): boolean => owed.some(line => line.url === word.url) || (context[on.url] ?? []).some(one => one.id === word.id)
      const aside = (word: Word): boolean => !word.call && Date.parse(word.at) >= partFrom && toSomeoneElse(word.body, account) && (found.session !== undefined || found.lost !== undefined)
      const again = missing.filter(word => has(word) || aside(word))
      if (again.length > 0) await see(gh, again, log)
      const leave = (word: Word, why: string): void => {
        left.add(word.id)
        log(`[github-auto-reply] ${word.url} by @${word.by} reaches no agent: ${why}`)
      }
      const before = missing.filter(word => !again.includes(word) && !word.call && Date.parse(word.at) < partFrom)
      for (const word of before) leave(word, found.why ?? `@${account} took no part there when it was written`)
      const news = missing.filter(word => !again.includes(word) && !before.includes(word))
      if (news.length === 0) return
      const { left: waiting, kept, dropped } = await hear(account, gh, on, news, context[on.url] ?? [], found, deps, log)
      if (kept.length > 0) context[on.url] = kept
      else delete context[on.url]
      for (const word of news) {
        if (dropped?.words.includes(word)) leave(word, dropped.why)
        else if (!waiting.includes(word)) {
          heard.add(word.id)
          log(`[github-auto-reply] ${word.url} by @${word.by} was missed: it goes to ${found.session !== undefined ? `session ${found.session.card.id}` : `a session started as @${account}`}`)
        }
      }
    }
    // One thread that cannot be read, deleted or out of reach, leaves the others to be.
    for (const [key, subject] of threads) await check(key, subject).catch((err: unknown) => log(`[github-auto-reply] the comments with no 👀 on ${key} could not be looked for as @${account}: ${err instanceof Error ? err.message : String(err)}`))
  } catch (err) {
    log(`[github-auto-reply] the comments with no 👀 could not be looked for as @${account}: ${err instanceof Error ? err.message : String(err)}`)
  }
  return { ...was, heard: [...heard].slice(-HEARD_KEPT), context, check: { from: was.check.from, at, left: [...left].slice(-HEARD_KEPT), settled } }
}

/** Put the account's 👀 on `words`: one that cannot be put is said in the log, and the second check puts it again. */
async function see(gh: GhRunner, words: Word[], log: (line: string) => void): Promise<void> {
  await gh(seenArgs(words.map(word => word.id)), homedir()).catch((err: unknown) => log(`[github-auto-reply] no 👀 could be put on ${words.map(word => word.url).join(', ')}: ${err instanceof Error ? err.message : String(err)}`))
}

/** What became of new words: those `left` unheard, those `kept` for the session's next resume, and those that reach no agent, and why. */
interface Outcome {
  left: Word[]
  kept: Word[]
  dropped?: { words: Word[]; why: string }
}

/**
 * The new words of `on` heard as `account`: handed to its session there, or a session started for
 * them: for the calls among them, or for all of them on a thread that `lost` its session.
 * Answers the words `left` unheard, to be read again at the next look, and those `kept` for the
 * session's next resume, or its start: written to a person, they resume it for nothing themselves.
 * `before` are the ones kept so far.
 */
async function hear(account: string, gh: GhRunner, on: Heard, words: Word[], before: Word[], { session, lost, why }: Found, deps: UnheardDeps, log: (line: string) => void): Promise<Outcome> {
  // Where the account only wrote, words that all call it are calls as any other's.
  if (session === undefined && (lost === undefined || (lost === 'wrote' && words.every(word => word.call)))) {
    // A call that names the account and is its writer's to make; anything else on a thread no session is on is talk.
    const calls: Word[] = []
    for (const word of words) if (word.call && sameLogin(await deps.calledAs(word.by, account).catch(() => undefined), account)) calls.push(word)
    const others = words.filter(word => !calls.includes(word))
    const dropped = others.length > 0 ? { dropped: { words: others, why: others.some(word => word.call) ? `@${account} is not its writer's to call` : (why ?? 'no session is on it') } } : {}
    if (calls.length === 0) return { left: [], kept: [], ...dropped }
    return { ...dropped, left: await startFor(account, gh, on, calls, { prompt: unheardPrompt(on, calls[0]!.by, account), attached: calls.map(word => wordLine(word, on)).join('\n') }, deps, log), kept: [] }
  }
  const its = words.filter(word => word.call || !toSomeoneElse(word.body, account))
  // Written to a person, they resume no ended session and start none: kept for what does, with their 👀 now, as OpenAgent saw them (#2932).
  if (its.length === 0 && session?.card.status !== 'running') {
    await see(gh, words, log)
    return { left: [], kept: [...before, ...words] }
  }
  const told = [...before, ...words]
  const after = [...(its.some(word => !word.call) ? ['', MAYBE_NOT_FOR_YOU] : []), ...(its.length < told.length ? ['', ADDRESSED_TO_OTHERS] : [])]
  const lines = [...told.map(word => wordLine(word, on)), ...after]
  if (session === undefined) {
    const left = await startFor(account, gh, on, its, { prompt: unheardPrompt(on, its[0]!.by, account, lost), attached: lines.join('\n') }, deps, log)
    if (left.length > 0) return { left: words, kept: before }
    await see(gh, words, log)
    return { left: [], kept: [] }
  }
  const text = [`On ${on.repo}#${on.number} (${on.url}):`, ...lines].join('\n')
  const whose = its.length > 0 ? its : words
  const by = whose.every(word => sameLogin(word.by, whose[0]!.by)) ? whose[0]!.by : undefined
  const message = { kind: 'message' as const, text, id: `github-${randomUUID()}`, by: { openagent: 'scheduler' as const, row: REPLY, ...(by !== undefined ? { for: by } : {}) } }
  const went = await (session.card.status === 'running' ? deps.hand(session, message) : deps.resume(session, text, by)).catch((err: unknown) => {
    log(`[github-auto-reply] the words on ${on.url} did not reach session ${session.card.id} as @${account}: ${err instanceof Error ? err.message : String(err)}`)
    return false
  })
  if (!went) return { left: words, kept: before }
  // Only now, the session has them: the 👀 says so, on every word, those kept before have theirs. Each is owed, but those
  // written to a person. Whether to answer is the agent's (#2770).
  await see(gh, words, log)
  if (its.length === 0) return { left: [], kept: [] }
  const handed = new Date().toISOString()
  await updateOwed(deps.owed(session), lines => owe(lines, its.map(word => ({ url: word.url, said: said(word, on), id: word.id, handed }))))
  return { left: [], kept: [] }
}

/**
 * A session started for `words` of `on` as `account`, whoever wrote the first one's, which owes them
 * from its start. Answers the words left unheard, for the next look: none once its run took them, or
 * when another machine holding the account has.
 */
async function startFor(account: string, gh: GhRunner, on: Heard, words: Word[], ask: Pick<UnheardStart, 'prompt' | 'attached'>, deps: UnheardDeps, log: (line: string) => void): Promise<Word[]> {
  const ids = words.map(word => word.id)
  const eyes = await gh(eyesArgs(ids), homedir()).then(answered => takenElsewhere(JSON.parse(answered) as unknown), (): string[] => [])
  if (ids.some(id => eyes.includes(`${id} ${account.toLowerCase()}`))) return []
  const by = words[0]!.by
  const refused = (why: string): void => log(`[github-auto-reply] no session for @${by}'s words on ${on.url} as @${account}: ${why}`)
  const why = await deps.notReady(account)
  if (why !== undefined) {
    refused(why)
    return words
  }
  // The 👀 first: another machine holding the account then leaves them.
  await see(gh, words, log)
  const handed = new Date().toISOString()
  const owedFor = deps.owedFor(on.url, account)
  const urls = words.map(word => word.url)
  await updateOwed(owedFor, lines => owe(lines, words.map(word => ({ url: word.url, said: said(word, on), id: word.id, handed }))))
  try {
    await deps.start({ for: on.url, account, by, ...ask })
    return []
  } catch (err) {
    // Heard only once a run took them: their 👀 and what it would owe go, and the next look tries again.
    refused(err instanceof Error ? err.message : String(err))
    await gh(unseenArgs(ids), homedir()).catch(() => undefined)
    await updateOwed(owedFor, lines => lines.filter(line => !urls.includes(line.url)))
    return words
  }
}

/** Whose a thread is: its session here, or `lost`, one the account opened, or wrote on and still open, whose session is neither here nor on another machine; else why no session is to hear it. */
interface Found {
  session?: PlacedRun
  lost?: Lost
  why?: string
}

/** The runs of this machine among `cards` that work as `account`. */
function ofAccount(account: string, cards: readonly PlacedRun[], deps: UnheardDeps): PlacedRun[] {
  const runsAs = deps.runsAs?.()
  // A session in a project's own folder is never woken nor handed to from GitHub (#2963), as `replies.ts` has it: the thread gets a session of its own.
  return cards.filter(({ card }) => card.caller?.['host'] === deps.host && sameLogin(card.caller?.['gitAccount'] ?? runsAs, account) && workedIn(card) !== 'folder')
}

/**
 * The thread's session as `account`, a run of this machine in any project or none: the newest one
 * started for the thread, or whose pull request it is, else the newest one the account's text or
 * comments there name as their writer (read only then), else the one that opened it by its log
 * ({@link openerOf}). With none, a thread the account opened is `lost`, and so is one it wrote on
 * that is still open (#3037), unless one of those links opens on another machine's dashboard: the
 * session is that machine's.
 */
async function sessionOf({ on, own, opened, over }: Read, account: string, cards: readonly PlacedRun[], deps: UnheardDeps): Promise<Found> {
  const mine = ofAccount(account, cards, deps)
  const newest = (of: PlacedRun[]): PlacedRun | undefined => [...of].sort((a, b) => b.card.startedAt.localeCompare(a.card.startedAt))[0]
  const its = newest(mine.filter(({ card }) => isFor(card, on.url)))
  if (its !== undefined) return { session: its }
  const texts = await own()
  const links = texts.flatMap(({ body }) => sessionsLinked(body))
  const session = newest(mine.filter(({ card }) => links.some(link => link.run === card.id))) ?? (opened !== undefined ? await openerOf(opened.addresses, opened.at, mine, deps.diary) : undefined)
  if (session !== undefined) return { session }
  if (opened === undefined && texts.length === 0) return { why: `@${account} wrote nothing there, and it does not call it` }
  if (!allHere(links, await deps.dashboard())) return { why: 'a session of another computer has the thread' }
  if (opened !== undefined) return { lost: 'opened' }
  return over ? { why: `the ${on.kind} is closed, and no session here worked on it` } : { lost: 'wrote' }
}
