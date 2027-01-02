import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { workedIn, type AnyDiaryLine, type SessionCard } from '@openagt/sessions'
import type { InboxLine } from '@openagt/agent-driver'
import { errorMessage } from '@openagt/git'
import { sessionsHome } from '@openagt/local-data'
import { COMMENT_MARK, sessionsPage, type GhRunner } from '@openagt/github'
import { type Reply, MAYBE_NOT_FOR_YOU, NAMES_A_PERSON, REPLY, REVIEW_LINE, agentSigned, answeredBy, discussionLine, eyesArgs, isForReview, named, namesSomeone, nodes, owedReminder, prose, readDiscussion, seenArgs, takenElsewhere, unseenArgs } from './replies.js'
import { Inbox, KEPT_MS, type KeptInbox } from './inbox.js'
import { placeOf } from './listed.js'
import { allHere, openedBy, openerOf, sessionsLinked } from './opener.js'
import { open, owe, readOwed, takeOwed, updateOwed, type OwedLine } from './owed.js'
import { UNANSWERED_MS, isNotice, isOverNow, notGoingOn, postNotice, settleOwed } from './unanswered.js'

/**
 * What people write to OpenAgent's agent accounts on a repository no project of this computer reads,
 * heard as a person hears it, by the account's own GitHub notifications: a ping (#2758: brillout's
 * `@brillout-agent make a PR` on nitedani/slopzero#2, a repository created that day, and nothing
 * happened), and every word on a thread a session of this computer is on (#2770: brillout's line
 * comment "Wrong place" on release-me#59, which a vike-app session opened). The reply check
 * (`replies.ts`) reads only the repository of each project the plugin is on in; this watcher reads,
 * for each agent account this computer holds, as that account, the threads it takes part in that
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
 * A call on a thread no session of this computer is on, as that account, gets the account's 👀 and
 * starts a session with no project for the thread (`for`: its address), whoever called's, as the
 * account: it clones the repository into its own folder, pushing to the account's fork when it
 * cannot write there (`github fork`). Not when that account's 👀 is on the call already: another
 * computer holding the account took it. A session that cannot start now (its agent provider not
 * ready), or whose session did not take it (its process refused it), leaves the call unheard, its 👀
 * taken back, and the next look tries again. On a thread the account opened itself, every word of
 * OpenAgent's people starts one, a call or not, so none is dropped for want of its session (#3035);
 * not when a session of another computer is linked there: its own computer hands it them. So it is on
 * a thread the account only wrote on, while it is open (#3037).
 *
 * A thread's session is a session of this computer, in any project or none, that works as the account:
 * the newest one started for the thread, or whose pull request it is (its record's, its copies'),
 * or whose link the account's pull request or a comment of its there carries (`github open`,
 * `github comment`), or, for a thread the account opened that none of these names, the one whose
 * log names it first as it was opened (`opener.ts`; #3033: `gh pr create` from a clone in `/tmp` is
 * on no record). Every word of
 * OpenAgent's people there reaches it, as `replies.ts` hands a project's session its callers' next words:
 * at once while it works, whatever command its agent waits on (#3056), a resume once it ended, in its own project, going on with this plugin
 * wherever that is switched off. Each gets the account's 👀 once the session has it, and is owed:
 * the 👀 says an agent was prompted, and whether to answer is the agent's (#2770). Words that do not
 * call it may be people talking to each other: the session is told it may leave them, clearing them.
 * Those that name a person may be for that person, as `replies.ts` has it: the session tells.
 *
 * The commits OpenAgent's people push to an open pull request the account opened reach its session too, which reviews them, as
 * on a project's repository (#3484: brillout's commit on json-serializer#30 got no review). Whose a commit is, is who pushed it,
 * as GitHub's activity of the branch says: anyone can write a commit under another's name. A commit takes no 👀 and is owed
 * nothing. A person can switch these reviews off, for all repos (Settings › Auto reply, #3467). Nobody asked for one in words, so it resumes an ended session only when one may go on by itself: the plugins
 * that limit automations, automation-usage-limit among them, hold it back until then (#3468). It starts no session.
 *
 * Issues, pull requests and discussions: their conversation, a pull request's reviews and line
 * comments, and the replies to a discussion's comments (#2909: brillout's call in the first message of
 * a discussion got nothing). Each look asks for the notifications of the last day, and reads the threads whose time of last
 * change is not the one it read them at, so a thread GitHub lists late is read all the same. Each word is a row of the
 * account's inbox by GitHub's id (`inbox.ts`), never by the notification's read state, which a person reading the account's inbox
 * changes (#2758's was read already): it leaves once a session has it and it has its 👀, or it is for no agent, and why; until
 * then its thread is read again at each look.
 */

/** How often a look is made: GitHub's own poll interval for notifications. */
export const LOOK_EVERY_MS = 60_000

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
  /** The review it was sent in, by GitHub's id: a review's text, and each of its line comments. */
  sent?: number
  /** A commit, by its short sha: its headline is the word's body, and `by` who pushed it. */
  commit?: string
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
  /** Why the commits pushed there could not be read: its words are heard all the same. */
  unread?: string
  /** What the account wrote there with OpenAgent, its own thread's text and its comments: asked only for a thread with new words. */
  own: () => Promise<Own[]>
  /** What the account wrote there since the time it was read from: its comments, its line comments and its replies. */
  replies: Reply[]
}

/** A session to start for a thread: the session's words, and whose it is. */
export interface UnheardStart {
  /** The thread's address: the session is started for it. */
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
  /** Every word and what became of it. */
  inbox: KeptInbox
  /** When each thread of the last day's notifications had last changed as it was read, by `owner/name#number`. */
  threads: Record<string, string>
  /** The threads whose words a session has, until it owes none of them any more: each with its session, none while it is only known as the thread's. */
  owing?: Owing[]
}

/** A thread whose session owes its words still, since when it has them, epoch ms, and that session. */
interface Owing {
  on: string
  at: number
  session?: string
}

/** A session of this computer with where it is kept: its project's folder, or the sessions home. */
export interface PlacedSession {
  card: SessionCard
  home: string
}

/** The watcher's hands: GitHub as each account, this computer's sessions, and starting and waking them. */
export interface UnheardDeps {
  /** OpenAgent's accounts this computer holds, by login: one of its people's own among them is a person's, and is left. */
  agents: () => readonly string[]
  /** The logins of this OpenAgent's people: only their words count. */
  people: () => Promise<readonly string[]>
  /** The repositories, `owner/name`, that a project of this computer reads for replies: left to that check. */
  covered: () => Promise<readonly string[]>
  /** After when the commits pushed to an agent's pull request count, epoch ms: never once a person switched their reviews off. */
  commitsAfter: () => Promise<number>
  /** `gh` as the account `login`. */
  ghAs: (login: string) => Promise<GhRunner>
  /** The account the call of `writer` naming `named` works as, on a team the caller's to call; none when it is not theirs. */
  calledAs: (writer: string, named: string) => Promise<string | undefined>
  /** Every session of this computer, of every project and none, as its record stands. */
  sessions: () => Promise<PlacedSession[]>
  /** The account sessions use, which a session whose record names none worked as. */
  runsAs?: () => string | undefined | Promise<string | undefined>
  /** A session's log as it stands, every line. */
  diary: (session: PlacedSession) => Promise<readonly AnyDiaryLine[]>
  /** Where this computer's dashboard is, as a link to one of its sessions opens. */
  dashboard: () => Promise<string>
  /** This computer's name, as a session's record names where it ran. */
  host: string
  /** Why a session as `account` cannot start now, in words; nothing when it can. */
  notReady: (account: string) => Promise<string | undefined>
  /** Start the session: resolves once its session took it, throws when it did not. */
  start: (start: UnheardStart) => Promise<void>
  /** Hand a message to a session while it works, to be read `now` or once the command its agent waits on ended: whether it has it. */
  hand: (session: PlacedSession, message: Extract<InboxLine, { kind: 'message' }> & { id: string }, now: boolean) => Promise<boolean>
  /** Whether an ended session may go on now with nobody having asked it to: the account it goes on with, where one is picked for it, or why it may not. */
  mayGoOn: (session: PlacedSession) => Promise<{ reason: string } | { account?: string }>
  /** Resume an ended session where it is kept with `text`, for `by`, on `account` where one is picked for it: whether its session took it (a session still held by a process does not); throws when its process refused it. */
  resume: (session: PlacedSession, text: string, by: string | undefined, account?: string) => Promise<boolean>
  /** Where a session keeps what it owes; and where what a session started for a thread, as an account, will owe waits. */
  owed: (session: PlacedSession) => string
  owedFor: (thread: string, account: string) => string
  /** Whether a session's agent did anything since `since`; undefined when that cannot be read. */
  acted: (session: PlacedSession, since: string) => Promise<boolean | undefined>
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
    `${post} Put 🚀 on ${lost ? 'each comment you answer or act on' : 'the call'} before you start: \`github-auto-reply working <its address>\`. It says you are on it: post no comment that only says so. Work you will not push within a few minutes: say at once, in one short comment, what you will build. When you are done, answer there: what you did, or why you did not.`,
  ].join('\n')
}

/** Where on the thread a word is, for a line comment: its file and line. */
const onLine = (word: Word): string => (word.line !== undefined ? `${word.line.path}${word.line.line !== undefined ? ` line ${word.line.line}` : ''}` : '')

/** A word as a session is told it: who, where, and what. */
const wordLine = (word: Word, heard: Heard): string => {
  if (word.commit !== undefined) return `- @${word.by} pushed ${word.commit} "${word.body}" (${word.url})`
  const what = word.opened ? 'opened' : word.review ? 'reviewed' : word.line !== undefined ? `commented on ${onLine(word)} of` : 'commented on'
  return `- @${word.by} ${what} ${heard.repo}#${heard.number} (${word.url}):\n${word.body}`
}

/** A word on one line, as a session's owed list shows it. */
const said = (word: Word, heard: Heard): string => `@${word.by} on ${heard.repo}#${heard.number}${word.line !== undefined ? `, ${onLine(word)}` : ''}: ${word.body.replace(/\s+/g, ' ').trim()}`

/** The pull requests a session's record names as its own: the one it opened, the ones before it, its copies'. */
const prsOf = (card: SessionCard): string[] => {
  const urls = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(pr => (typeof pr?.url === 'string' ? [pr.url as string] : [])) : [])
  return [...(card.pr !== undefined ? [card.pr.url] : []), ...urls(card.caller?.['earlierPrs']), ...urls(card.caller?.['copyPrs'])].map(url => url.toLowerCase())
}

/** Whether a session was started for the thread at `url`, or its pull request is it. */
const isFor = (card: SessionCard, url: string): boolean => (typeof card.caller?.['for'] === 'string' && card.caller['for'].toLowerCase() === url.toLowerCase()) || prsOf(card).includes(url.toLowerCase())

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

/** The pushes that change what is on a branch, as GitHub's activity of it names them: not its making, which the account does as it opens its pull request. */
const PUSHES = new Set(['push', 'force_push'])

/**
 * The commits on the pull request `number` of `repo` for the account that opened it to review ({@link isForReview}), each as a
 * word of whoever of `people` pushed it since `since`, at most a day ago, from when they first did.
 */
async function readPushed(gh: GhRunner, { repo, number }: Subject, url: string, since: string, people: readonly string[], agents: readonly string[]): Promise<[Node, Partial<Word>][]> {
  const read = async (...args: string[]): Promise<unknown> => JSON.parse(await gh(['api', ...args], homedir()))
  const head = ((await read(`repos/${repo}/pulls/${number}`)) as Node)['head'] as Node
  const from = text((head['repo'] as Node | null)?.['full_name'])
  // Its fork is gone: nobody pushes there any more.
  if (from === undefined) return []
  const activity = (await read(`repos/${from}/activity?ref=${encodeURIComponent(`refs/heads/${String(head['ref'])}`)}&time_period=day&per_page=100`)) as Node[]
  const pushes = activity.flatMap(push => {
    const by = text((push['actor'] as Node | null)?.['login'])
    const at = text(push['timestamp'])
    return by !== undefined && at !== undefined && PUSHES.has(String(push['activity_type'])) && Date.parse(at) > Date.parse(since) && people.some(person => sameLogin(person, by)) ? [{ by, at, range: `${String(push['before'])}...${String(push['after'])}` }] : []
  })
  if (pushes.length === 0) return []
  // What each push brought, the oldest first. A rebase brings the base branch's commits too, which are not the pull request's.
  const brought = new Map<string, { by: string; at: string }>()
  for (const { by, at, range } of pushes.reverse()) for (const sha of (await read(`repos/${from}/compare/${range}`, '--jq', '[.commits[].sha]')) as string[]) if (!brought.has(sha)) brought.set(sha, { by, at })
  return ((await read(`repos/${repo}/pulls/${number}/commits?per_page=100`, '--paginate')) as Node[]).flatMap((node): [Node, Partial<Word>][] => {
    const sha = String(node['sha'])
    const push = brought.get(sha)
    const message = text((node['commit'] as Node)['message']) ?? ''
    const login = (who: string): string | undefined => text((node[who] as Node | null)?.['login'])
    if (push === undefined || !isForReview({ wrote: login('author'), committed: login('committer'), message, parents: (node['parents'] as unknown[]).length }, agents)) return []
    return [[{ node_id: node['node_id'], user: { login: push.by }, body: message.split('\n')[0], created_at: push.at, html_url: `${url}/commits/${sha}` }, { commit: sha.slice(0, 7), call: false }]]
  })
}

/** The issue or pull request `number` of `repo` as `account` reads it: its text, its comments since `since`, a pull request's line comments and reviews, and the commits pushed to an open one it opened. */
async function readIssue(gh: GhRunner, account: string, subject: Subject, since: string, people: readonly string[], agents: readonly string[], commitsAfter: () => Promise<number>): Promise<Read> {
  const { repo, number } = subject
  const thread = JSON.parse(await gh(['api', `repos/${repo}/issues/${number}`], homedir())) as Node
  const read = async (path: string, ...every: string[]): Promise<Node[]> => {
    const got = JSON.parse(await gh(['api', path, ...every], homedir())) as unknown
    return Array.isArray(got) ? (got as Node[]) : []
  }
  const pull = thread['pull_request'] !== undefined
  const [comments, lines, reviews] = await Promise.all([
    read(`repos/${repo}/issues/${number}/comments?per_page=100&since=${since}`),
    pull ? read(`repos/${repo}/pulls/${number}/comments?per_page=100&since=${since}`) : [],
    // GitHub lists the oldest first, and has no `since` here: every page, or the 101st review is never read.
    pull ? read(`repos/${repo}/pulls/${number}/reviews?per_page=100`, '--paginate') : [],
  ])
  const url = text(thread['html_url']) ?? `https://github.com/${repo}/issues/${number}`
  const opened = openedAs(account, thread, [url])
  const over = thread['state'] === 'closed'
  let unread: string | undefined
  const after = pull && !over && opened.opened !== undefined ? await commitsAfter() : Infinity
  const pushed = after === Infinity ? [] : await readPushed(gh, subject, url, new Date(Math.max(Date.parse(since), after)).toISOString(), people, agents).catch((err: unknown) => ((unread = errorMessage(err)), []))
  return {
    on: { repo, number, url, kind: pull ? 'pull request' : 'issue' },
    ...opened,
    over,
    ...(unread !== undefined ? { unread } : {}),
    words: [
      [thread, { opened: true }],
      ...comments.map((node): [Node, Partial<Word>] => [node, {}]),
      ...lines.map((node): [Node, Partial<Word>] => [node, { line: { path: text(node['path']) ?? '', ...(typeof (node['line'] ?? node['original_line']) === 'number' ? { line: (node['line'] ?? node['original_line']) as number } : {}) }, ...sentIn(node['pull_request_review_id']) }]),
      // A review's line comments are words of their own; a review's text, when it has one.
      ...reviews.map((node): [Node, Partial<Word>] => [{ ...node, created_at: node['submitted_at'] }, { review: true, ...sentIn(node['id']) }]),
      ...pushed,
    ],
    replies: repliesBy(account, [...comments, ...lines]),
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
    replies: repliesBy(account, comments),
    own: async () => [...ownText(account, thread), ...commentsBy(account, comments)],
  }
}

/** The review of GitHub's id `review` a word was sent in. */
const sentIn = (review: unknown): Pick<Word, 'sent'> => (typeof review === 'number' ? { sent: review } : {})

/** When `account` opened `thread` itself, at `addresses`. */
const openedAs = (account: string, thread: Node, addresses: string[]): Pick<Read, 'opened'> => {
  const at = text(thread['created_at'])
  return at !== undefined && openedBy(account, loginOf(thread), text(thread['body']) ?? '') ? { opened: { at, addresses } } : {}
}

/** The text of `thread`, when `account` opened it itself. */
const ownText = (account: string, thread: Node): Own[] => (openedBy(account, loginOf(thread), text(thread['body']) ?? '') ? [ownOf(thread)] : [])

const ownOf = (node: Node): Own => ({ body: text(node['body']) ?? '', at: text(node['created_at']) ?? '' })

/** The comments `account` wrote with OpenAgent: a notice of OpenAgent's own code is none. */
const commentsBy = (account: string, comments: Node[]): Own[] => comments.filter(node => sameLogin(loginOf(node), account)).map(ownOf).filter(({ body }) => body.includes(COMMENT_MARK) && !isNotice(body))

/** The same comments as what answers a word there, each with its address, and, a line comment, with the one whose thread it is in. */
const repliesBy = (account: string, comments: Node[]): Reply[] =>
  comments
    .filter(node => commentsBy(account, [node]).length > 0)
    .map(node => ({ ...ownOf(node), by: account, ...(text(node['html_url']) !== undefined ? { url: text(node['html_url'])! } : {}), ...(typeof node['in_reply_to_id'] === 'number' ? { thread: `${node['in_reply_to_id']}` } : {}) }))

async function readKept(path: string): Promise<Kept> {
  const read = await readFile(path, 'utf8').then(text => JSON.parse(text) as Partial<Kept>, () => ({}) as Partial<Kept>)
  const accounts: Kept['accounts'] = {}
  for (const [login, one] of Object.entries(typeof read.accounts === 'object' && read.accounts !== null ? read.accounts : {})) {
    const inbox = Inbox.read(one?.inbox)
    if (inbox !== undefined) accounts[login.toLowerCase()] = { inbox, threads: typeof one.threads === 'object' && one.threads !== null ? one.threads : {}, ...(Array.isArray(one.owing) ? { owing: one.owing } : {}) }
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
 * One look: for each agent account, the threads off this computer's projects that changed since its
 * look before, or have a word still to be settled, and what OpenAgent's people wrote there, heard ({@link hear}). An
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
      kept.accounts[key] = { inbox: { floor: now, rows: [] }, threads: {} }
      continue
    }
    try {
      kept.accounts[key] = await lookAs(account, was, { deps, now, people, covered, log })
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

/** The threads of `account`'s notifications since `since`, off this computer's projects, each with when it last changed. */
async function threadsSince(gh: GhRunner, since: string, covered: ReadonlySet<string>): Promise<Map<string, Subject & { updatedAt?: string }>> {
  const threads = new Map<string, Subject & { updatedAt?: string }>()
  for (let page = 1; ; page++) {
    const listed = JSON.parse(await gh(['api', `notifications?all=true&participating=true&per_page=50&since=${since}&page=${page}`], homedir())) as unknown
    const its = Array.isArray(listed) ? (listed as Node[]) : []
    for (const notification of its) {
      const subject = subjectOf(notification)
      if (subject === undefined || covered.has(subject.repo.toLowerCase())) continue
      const updatedAt = text(notification['updated_at'])
      threads.set(keyOf(subject), { ...subject, ...(updatedAt !== undefined ? { updatedAt } : {}) })
    }
    if (its.length < 50) return threads
  }
}

const keyOf = (subject: Subject): string => `${subject.repo.toLowerCase()}#${subject.number}`

/** The thread at `url`, as a notification names it. */
function subjectAt(url: string): Subject | undefined {
  const place = placeOf(url)
  const repo = /^https:\/\/[^/]+\/([^/]+\/[^/]+)\//.exec(url)?.[1]
  return place !== undefined && repo !== undefined ? { repo, number: place.number, discussion: place.kind === 'discussion' } : undefined
}

const readAs = (gh: GhRunner, account: string, subject: Subject, since: string, people: readonly string[], agents: readonly string[], commitsAfter: () => Promise<number>): Promise<Read | undefined> =>
  subject.discussion ? readTalk(gh, account, subject) : readIssue(gh, account, subject, since, people, agents, commitsAfter)

/** The words of OpenAgent's `people` on a thread read as `account`, written after `since`. */
const wordsOf = (read: Read, account: string, people: readonly string[], since: string): Word[] =>
  read.words.flatMap(([node, kind]): Word[] => {
    const id = text(node['node_id'])
    const by = loginOf(node)
    const body = text(node['body'])?.trim()
    const at = text(node['created_at'])
    const url = text(node['html_url'])
    if (id === undefined || by === undefined || body === undefined || at === undefined || url === undefined) return []
    if (Date.parse(at) <= Date.parse(since) || sameLogin(by, account) || agentSigned(body)) return []
    if (!people.some(person => sameLogin(person, by))) return []
    return [{ id, by, body, at, url, call: named(prose(body), [account]).length > 0, ...kind }]
  })

/** One account's look: its inbox, and what else it knows, as the next look finds them. */
async function lookAs(account: string, was: KeptAccount, { deps, now, people, covered, log }: Look): Promise<KeptAccount> {
  const gh = await deps.ghAs(account)
  const inbox = new Inbox(was.inbox)
  const since = new Date(was.inbox.floor).toISOString()
  const put = (ids: string[]): Promise<unknown> => gh(seenArgs(ids), homedir())
  const eyes: Eyes = { put: ids => inbox.see(ids, undefined, put, now, log), had: ids => inbox.eyed(ids) }
  await inbox.seeAgain(put, now, log)
  const listed = await threadsSince(gh, since, covered)
  const wanted = new Map<string, Subject & { updatedAt?: string }>([...listed].filter(([key, { updatedAt }]) => updatedAt === undefined || was.threads[key] !== updatedAt))
  const open = inbox.unsettled().filter(row => row.session === undefined)
  const cards = wanted.size > 0 || open.length > 0 || was.owing !== undefined ? await deps.sessions() : []
  for (const row of open) {
    const subject = subjectAt(row.on)
    if (subject === undefined || wanted.has(keyOf(subject))) continue
    // It waits for when its session may go on by itself, maybe for hours: GitHub is not asked for its thread at each look till then.
    const waiting = row.to !== undefined ? cards.find(({ card }) => card.id === row.to) : undefined
    if (waiting !== undefined && waiting.card.status !== 'running' && 'reason' in (await deps.mayGoOn(waiting))) continue
    wanted.set(keyOf(subject), listed.get(keyOf(subject)) ?? subject)
  }
  const threads = Object.fromEntries([...listed].flatMap(([key]) => (was.threads[key] !== undefined ? [[key, was.threads[key]]] : [])))
  const owing = new Map((was.owing ?? []).map(one => [one.on, one]))
  const unread: { on: string; why: string }[] = []
  for (const [key, subject] of wanted) {
    const read = await readAs(gh, account, subject, since, people, deps.agents(), deps.commitsAfter).catch((err: unknown) => {
      // Read again at the next look; the other threads are heard now.
      const why = err instanceof Error ? err.message : String(err)
      log(`[github-auto-reply] ${key} could not be read as @${account}: ${why}`)
      unread.push({ on: `https://github.com/${subject.repo}/${subject.discussion ? 'discussions' : 'issues'}/${subject.number}`, why: `It could not be read: ${why}` })
      return undefined
    })
    if (unread.some(({ on }) => subjectAt(on)?.repo === subject.repo && subjectAt(on)?.number === subject.number)) continue
    if (subject.updatedAt !== undefined) threads[key] = subject.updatedAt
    const all = read !== undefined ? wordsOf(read, account, people, since) : []
    for (const row of inbox.unsettled()) if (row.session === undefined && subjectAt(row.on) !== undefined && keyOf(subjectAt(row.on)!) === key && !all.some(word => word.id === row.key)) inbox.drop(row.key)
    if (read === undefined) continue
    const { on } = read
    if (read.unread !== undefined) {
      log(`[github-auto-reply] the commits pushed to ${key} could not be read as @${account}: ${read.unread}`)
      unread.push({ on: on.url, why: `The commits pushed there could not be read: ${read.unread}` })
    }
    for (const word of all) inbox.add(word.id, { id: word.id, at: word.at, url: word.url, by: word.by, on: on.url }, now)
    const words = all.filter(word => inbox.unsettled().some(row => row.key === word.id && row.session === undefined))
    if (words.length === 0) continue
    const heard = await sessionOf(read, account, cards, deps).then(
      found => hear(account, gh, on, words, found, deps, log, eyes),
      (err: unknown): HeardAs => {
        const why = `The session of its thread could not be looked for: ${err instanceof Error ? err.message : String(err)}`
        log(`[github-auto-reply] ${on.url} as @${account}: ${why}`)
        return { left: words, why }
      },
    )
    const nobodys = new Map(heard.nobodys)
    for (const word of words) {
      if (nobodys.has(word)) inbox.leave(word.id, nobodys.get(word)!, log)
      else if (heard.waits !== undefined) inbox.wait(word.id, heard.why ?? 'Its session may not go on now', heard.waits)
      else if (heard.left.includes(word)) inbox.hold(word.id, heard.why ?? 'No session has it')
      else if (heard.session !== undefined) {
        inbox.give([word.id], heard.session)
        owing.set(on.url, { on: on.url, at: now, ...(cards.some(({ card }) => card.id === heard.session) ? { session: heard.session } : {}) })
      }
      else inbox.leave(word.id, heard.none ?? 'it calls no agent', log)
    }
  }
  inbox.unread(unread, now)
  // What its sessions owe there: as `replies.ts` settles it, its session woken once for what it ended with open.
  const mine = was.owing !== undefined ? await ofAccount(account, cards, deps) : []
  for (const one of was.owing ?? []) {
    const owes = await owesStill(account, gh, one, mine, { deps, now, log }).catch((err: unknown) => (log(`[github-auto-reply] what is owed on ${one.on} could not be read: ${errorMessage(err)}`), true))
    if (!owes) owing.delete(one.on)
  }
  return { inbox: inbox.kept(now, log), threads, ...(owing.size > 0 ? { owing: [...owing.values()] } : {}) }
}

/** Settle what the session of a thread owes there, once it ended ({@link settleOwed}), and wake it for what it ended with open: whether it owes anything still. */
async function owesStill(account: string, gh: GhRunner, { on, at: since, session }: Owing, mine: readonly PlacedSession[], { deps, now, log }: Pick<Look, 'deps' | 'now' | 'log'>): Promise<boolean> {
  const its = mine.filter(({ card }) => (session !== undefined ? card.id === session : isFor(card, on))).sort((a, b) => b.card.startedAt.localeCompare(a.card.startedAt))[0]
  const subject = subjectAt(on)
  if (subject === undefined) return false
  // One that starts is on no record yet.
  if (its === undefined) return now - since < KEPT_MS
  if (!isOverNow(its.card)) return true
  const path = deps.owed(its)
  // One that failed before its agent began never took what it was started for: it owes it all the same.
  const from = deps.owedFor(on, account)
  if (its.card.status === 'failed' && (await readOwed(from)).length > 0) await takeOwed(from, path)
  const standing = open(await readOwed(path))
  if (standing.length === 0) return false
  const first = standing.map(line => line.handed).sort()[0]!
  // No commits: one is owed nothing.
  const read = await readAs(gh, account, subject, first, [], deps.agents(), async () => Infinity)
  const at = (line: OwedLine): number => Date.parse(text(read?.words.find(([node]) => node['html_url'] === line.url)?.[0]['created_at']) ?? line.handed)
  const page = async (): Promise<string> => `${sessionsPage(await deps.dashboard(), its.home === sessionsHome() ? undefined : its.home)}/${encodeURIComponent(its.card.id)}`
  const wake = await settleOwed({
    card: its.card, path, now, log, cwd: homedir(), repo: subject.repo,
    gh: async () => gh,
    answer: line => answeredBy(line, answerable(read, line), read?.replies ?? [], account),
    since: line => (read === undefined ? 'unread' : read.replies.find(reply => Date.parse(reply.at) > at(line))),
    looked: () => true,
    acted: since => deps.acted(its, since),
    page,
  })
  if (wake.length === 0) return open(await readOwed(path)).length > 0
  const urls = wake.map(line => line.url)
  const mark = (what: Partial<OwedLine>): Promise<unknown> => updateOwed(path, lines => lines.map(line => (urls.includes(line.url) ? { ...line, ...what } : line)))
  try {
    if (await deps.resume(its, owedReminder(wake), undefined)) await mark({ woken: new Date(now).toISOString() })
  } catch (err) {
    log(`[github-auto-reply] session ${its.card.id} could not go on with what it owes on ${on}: ${errorMessage(err)}`)
    // Its writers are told once: the next looks try to wake it all the same.
    if (now - Date.parse(its.card.endedAt ?? '') < UNANSWERED_MS || wake.some(line => line.notice !== undefined)) return true
    const held = (await deps.notReady(account)) !== undefined ? ('not-ready' as const) : undefined
    await mark({ notice: await postNotice(gh, { cwd: homedir(), repo: subject.repo, number: subject.number }, urls, notGoingOn(urls, held, undefined, await page())) })
  }
  return true
}

/** A comment a session owes, as the thread's read has it, for what answers it: a line comment with the one whose thread it is in. */
function answerable(read: Read | undefined, line: OwedLine): { at: string; body: string; thread?: string } | undefined {
  const [node, kind] = read?.words.find(([node]) => node['html_url'] === line.url) ?? []
  if (node === undefined) return undefined
  return { ...ownOf(node), ...(kind?.line !== undefined ? { thread: `${typeof node['in_reply_to_id'] === 'number' ? node['in_reply_to_id'] : node['id']}` } : {}) }
}

/**
 * What became of the words heard on a thread: those `left` with no session, and `why`, to be heard again at the next look, or,
 * with `waits`, once the session it names may go on by itself; the session that has the others, or why they are for none;
 * `nobodys`, those among them that are not, each with why.
 */
interface HeardAs {
  left: Word[]
  why?: string
  waits?: string
  session?: string
  none?: string
  nobodys?: [Word, string][]
}

/** The account's 👀 on words, by GitHub's ids: `put` puts them, again later when GitHub refuses, and `had` says they are there. */
interface Eyes {
  put: (ids: string[]) => Promise<void>
  had: (ids: string[]) => void
}

/**
 * The new words of `on` heard as `account`: handed to its session there, or a session started for
 * them: for the calls among them, or for all of them on a thread that `lost` its session.
 */
async function hear(account: string, gh: GhRunner, on: Heard, words: Word[], { session, lost, why: noSession }: Found, deps: UnheardDeps, log: (line: string) => void, eyes: Eyes): Promise<HeardAs> {
  const isCommit = (word: Word): boolean => word.commit !== undefined
  // Pushed commits are for the session that made the pull request, and start none.
  if (session === undefined && words.some(isCommit)) {
    const said = words.filter(word => !isCommit(word))
    const heard: HeardAs = said.length > 0 ? await hear(account, gh, on, said, { ...(lost !== undefined ? { lost } : {}), ...(noSession !== undefined ? { why: noSession } : {}) }, deps, log, eyes) : { left: [] }
    return { ...heard, nobodys: [...(heard.nobodys ?? []), ...words.filter(isCommit).map((word): [Word, string] => [word, noSession ?? 'the session of its pull request is not found'])] }
  }
  // Where the account only wrote, words that all call it are calls as any other's.
  if (session === undefined && (lost === undefined || (lost === 'wrote' && words.every(word => word.call)))) {
    // A call that names the account and is its writer's to make; anything else on a thread no session is on is talk.
    const calls: Word[] = []
    for (const word of words) if (word.call && sameLogin(await deps.calledAs(word.by, account).catch(() => undefined), account)) calls.push(word)
    // A review that calls the agent ("fix what I wrote on the lines") calls it for each of its line comments.
    const its = words.filter(word => calls.includes(word) || (word.sent !== undefined && calls.some(call => call.sent === word.sent)))
    const nobodys = words.filter(word => !its.includes(word)).map((word): [Word, string] => [word, word.call ? `@${account} is not its writer's to call` : (noSession ?? 'no session is on it')])
    if (calls.length === 0) return { left: [], nobodys }
    return { ...(await startFor(account, gh, on, its, { prompt: unheardPrompt(on, calls[0]!.by, account), attached: its.map(word => wordLine(word, on)).join('\n') }, deps, log, eyes)), nobodys }
  }
  const talk = words.filter(word => !word.call && !isCommit(word))
  const after = [...(words.some(isCommit) ? ['', REVIEW_LINE] : []), ...(talk.length > 0 ? ['', MAYBE_NOT_FOR_YOU] : []), ...(talk.some(word => namesSomeone(word.body)) ? ['', NAMES_A_PERSON] : [])]
  const lines = [...words.map(word => wordLine(word, on)), ...after]
  if (session === undefined) return startFor(account, gh, on, words, { prompt: unheardPrompt(on, words[0]!.by, account, lost), attached: lines.join('\n') }, deps, log, eyes)
  // Nobody asked it in words to go on: it does only when one may by itself.
  const may = session.card.status !== 'running' && words.every(isCommit) ? await deps.mayGoOn(session) : {}
  if ('reason' in may) return { left: words, waits: session.card.id, why: may.reason }
  const text = [`On ${on.repo}#${on.number} (${on.url}):`, ...lines].join('\n')
  const by = words.every(word => sameLogin(word.by, words[0]!.by)) ? words[0]!.by : undefined
  const message = { kind: 'message' as const, text, id: `github-${randomUUID()}`, by: { openagent: 'scheduler' as const, automation: REPLY, ...(by !== undefined ? { for: by } : {}) } }
  const its = words.filter(word => !isCommit(word))
  const went = await (session.card.status === 'running' ? deps.hand(session, message, its.length > 0) : deps.resume(session, text, by, may.account)).catch((err: unknown) => {
    log(`[github-auto-reply] the words on ${on.url} did not reach session ${session.card.id} as @${account}: ${err instanceof Error ? err.message : String(err)}`)
    return false
  })
  if (!went) return { left: words, why: `Session ${session.card.id} could not be handed it` }
  // Only now, the session has them: the 👀 says so, on every word. Each is owed: whether to answer is the agent's (#2770).
  // A commit takes no reaction on GitHub, and no answer clears it.
  eyes.had(words.filter(isCommit).map(word => word.id))
  if (its.length === 0) return { left: [], session: session.card.id }
  await eyes.put(its.map(word => word.id))
  const handed = new Date().toISOString()
  await updateOwed(deps.owed(session), lines => owe(lines, its.map(word => ({ url: word.url, said: said(word, on), id: word.id, handed }))))
  return { left: [], session: session.card.id }
}

/**
 * A session started for `words` of `on` as `account`, whoever wrote the first one's, which owes them
 * from its start. Answers the words left with no session, for the next look, and why: none once its session took them, or
 * when another computer holding the account has.
 */
async function startFor(account: string, gh: GhRunner, on: Heard, words: Word[], ask: Pick<UnheardStart, 'prompt' | 'attached'>, deps: UnheardDeps, log: (line: string) => void, eyes: Eyes): Promise<Pick<HeardAs, 'left' | 'why' | 'session' | 'none'>> {
  const ids = words.map(word => word.id)
  const taken = await gh(eyesArgs(ids), homedir()).then(answered => takenElsewhere(JSON.parse(answered) as unknown), (): string[] => [])
  if (ids.some(id => taken.includes(`${id} ${account.toLowerCase()}`))) return { left: [], none: 'an agent of another computer took it' }
  const by = words[0]!.by
  const refused = (why: string): void => log(`[github-auto-reply] no session for @${by}'s words on ${on.url} as @${account}: ${why}`)
  const why = await deps.notReady(account)
  if (why !== undefined) {
    refused(why)
    return { left: words, why: `No session could be started for it: ${why}` }
  }
  // The 👀 first: another computer holding the account then leaves them.
  const put = await gh(seenArgs(ids), homedir()).then(() => true, () => false)
  const handed = new Date().toISOString()
  const owedFor = deps.owedFor(on.url, account)
  const urls = words.map(word => word.url)
  await updateOwed(owedFor, lines => owe(lines, words.map(word => ({ url: word.url, said: said(word, on), id: word.id, handed }))))
  try {
    await deps.start({ for: on.url, account, by, ...ask })
    if (put) eyes.had(ids)
    else await eyes.put(ids)
    return { left: [], session: `for ${on.url}` }
  } catch (err) {
    // Heard only once a session took them: their 👀 and what it would owe go, and the next look tries again.
    const why = err instanceof Error ? err.message : String(err)
    refused(why)
    await gh(unseenArgs(ids), homedir()).catch(() => undefined)
    await updateOwed(owedFor, lines => lines.filter(line => !urls.includes(line.url)))
    return { left: words, why: `No session could be started for it: ${why}` }
  }
}

/** Whose a thread is: its session here, or `lost`, one the account opened, or wrote on and still open, whose session is neither here nor on another computer; else why no session is to hear it. */
interface Found {
  session?: PlacedSession
  lost?: Lost
  why?: string
}

/** The sessions of this computer among `cards` that work as `account`. */
async function ofAccount(account: string, cards: readonly PlacedSession[], deps: UnheardDeps): Promise<PlacedSession[]> {
  const runsAs = await deps.runsAs?.()
  // A session in a project's own folder is never woken nor handed to from GitHub (#2963), as `replies.ts` has it: the thread gets a session of its own.
  return cards.filter(({ card }) => card.caller?.['host'] === deps.host && sameLogin(card.caller?.['gitAccount'] ?? runsAs, account) && workedIn(card) !== 'folder')
}

/**
 * The thread's session as `account`, a session of this computer in any project or none: the newest one
 * started for the thread, or whose pull request it is, else the newest one the account's text or
 * comments there name as their writer (read only then), else the one that opened it by its log
 * ({@link openerOf}). With none, a thread the account opened is `lost`, and so is one it wrote on
 * that is still open (#3037), unless one of those links opens on another computer's dashboard: the
 * session is that computer's.
 */
async function sessionOf({ on, own, opened, over }: Read, account: string, cards: readonly PlacedSession[], deps: UnheardDeps): Promise<Found> {
  const mine = await ofAccount(account, cards, deps)
  const newest = (of: PlacedSession[]): PlacedSession | undefined => [...of].sort((a, b) => b.card.startedAt.localeCompare(a.card.startedAt))[0]
  const its = newest(mine.filter(({ card }) => isFor(card, on.url)))
  if (its !== undefined) return { session: its }
  const texts = await own()
  const links = texts.flatMap(({ body }) => sessionsLinked(body))
  const session = newest(mine.filter(({ card }) => links.some(link => link.session === card.id))) ?? (opened !== undefined ? await openerOf(opened.addresses, opened.at, mine, deps.diary) : undefined)
  if (session !== undefined) return { session }
  if (opened === undefined && texts.length === 0) return { why: `@${account} wrote nothing there, and it does not call it` }
  if (!allHere(links, await deps.dashboard())) return { why: 'a session of another computer has the thread' }
  if (opened !== undefined) return { lost: 'opened' }
  return over ? { why: `the ${on.kind} is closed, and no session here worked on it` } : { lost: 'wrote' }
}
