import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { listCopiedSessions, listSessions, type SessionCard } from '@openagt/sessions'
import type { AssignedSessions } from '@openagt/github/plugin'
import { accountLogins, accountsRoot, adderOf, nodeGhRunner, peopleLogins, type GhRunner } from '@openagt/github'
import type { Held } from '@openagt/automations'
import { errorMessage } from '@openagt/git'
import { dashboardUrl } from '@openagt/local-data/secure-address'
import type { Settings } from '@openagt/plugins'
import { isAgentLogin } from '@openagt/team'
import { calledHere, runsHere } from './accounts-here.js'
import { autoReplyIn, startsAfter, type New, type RepoReply } from './auto-reply.js'
import { MAINTAINERS, NAMES_A_PERSON, agentSigned, callIn, callable, changedSince, heldBackIn, issueEyesArgs, issueOpener, lastDiscussion, lookedPath, namesSomeone, seenArgs, unseenArgs, type Owing } from './replies.js'
import { GONE } from './inbox.js'
import { placeOf } from './listed.js'
import { owe, owedForPath, updateOwed } from './owed.js'
import { NOTICE_AGAIN_MS, UNANSWERED_MS, isNotice, isOverNow, notStarted, postNotice, putRocket } from './unanswered.js'

/**
 * The new issues an agent answers within a minute or two (#2588), as the reply automation's check reads them with
 * `github-auto-reply replies --since`: the automation has `each`, so the scheduler starts one `/reply` session per item, its record
 * naming the issue (`for`), for whoever opened it, as for a call. The session answers it as the reply skill says, and its
 * uncertainty skill decides whether it works on it.
 *
 * A person switches it on for each repo, in Settings › Auto reply (`auto-reply.ts`, #3467), and picks there what starts a session:
 * the issues people open, the ones agents open, and the new discussions, which are read and answered as the issues are. What was
 * opened before, or while its box was not ticked, starts nothing.
 *
 * Only an issue someone who can write to the project opened starts a session: only they start a session,
 * which is theirs. An outsider's issue starts nothing; once a maintainer calls the agent there,
 * the reply look starts a session, the caller's.
 *
 * New is opened since the automation was switched on on this computer (`since`), and still open. Left out:
 * - an issue a session of this computer is for: answered already, or a maintainer called the agent there
 *   and the reply look started a session for it;
 * - one that calls the agent as it opens, a maintainer's `/agent` or `@` and an agent's account
 *   (not a person's own, `callable`): the reply look starts its session as for any call;
 * - one an agent answered, from this computer or another (a comment with an agent's mark), or took:
 *   an agent's account (`isAgentLogin`) put 👀 on it, as this check does (#2665). Anyone else's 👀 takes nothing: nobody
 *   says they answer it (#3323: a 👀 as a person's own account, with no answer after it, kept every agent off the issue);
 * - one an agent opened: one of OpenAgent's accounts, whatever its body says, but a report from the
 *   dashboard posted for a person, its first line naming them (`reportedBy`): that is the person's
 *   issue, answered as one they opened when they can write to the project, which GitHub is asked
 *   ({@link writesArgs}), and none else (#2973). A person may write 🤖 or paste an agent's words in
 *   their own issue, and it is still theirs to be answered;
 * - one a maintainer other than whoever opened it commented on before its session started: a person took it.
 *   Whoever opened it adding to it in a comment takes nothing, it is more of the report (#2877: #2848
 *   waited for a free session, its opener commented twice meanwhile, and no look listed it again), unless
 *   the comment calls the agent: the reply look starts that session, as for a call in the issue's text.
 *
 * Each issue it tells gets 👀 as it is first told, as the account its session works as, so whoever opened
 * it sees at once that OpenAgent saw it, also while it waits for a session: the automation's cap is held, or a limit on
 * automations is reached, as opening an issue is no direct instruction to an agent, where a comment to one is (#3468).
 * It is told again at each look until then: this check's own 👀, kept in its cache, takes it
 * from no session of this computer (#2829), another agent's does. Of several that wait, the oldest is told
 * first, and takes the next free session (#3090). The comments its opener wrote in it get
 * their 👀 with it, or at the first look after they were written (#2886). Its session owes the issue and
 * those comments, as a call's session owes the call, but for a comment that begins with @ and a person,
 * which is for that person (#2597): its agent puts its 🚀 on each as it starts on it, and clears it. So it is told each, with its
 * address, as a call's session is (#3084: told the issue alone, #3080's put its 🚀 there and on neither comment).
 *
 * One GitHub call a look: the {@link ISSUES_LIMIT} issues opened last, a GraphQL read, which costs
 * the account it reads as a point of the 5000 it has an hour for everything. A look is every
 * 15 seconds, as the reply automation checks, so it first asks GitHub whether any issue or pull request changed ({@link CHANGED}),
 * by the answer it last had (its ETag), free when nothing did: a new issue, a comment and a closing
 * each change one. A discussion changes none of them: the reply look, which runs just before, asks GitHub which one changed last,
 * and keeps it ({@link lastDiscussion}). When nothing changed since a read that found no new issue, nothing is read, but
 * every {@link ISSUES_READ_EVERY_MS}, for a 👀 an agent elsewhere put, which changes no issue. A
 * read that found one reads again at the next look, until none is left: its session is not started yet
 * (the automation's cap is held), and an agent elsewhere may take it meanwhile. What the question last
 * answered, when the last read found none, and the issues and comments this check put 👀 on that wait for a session,
 * are a cache in the clone's own `.git` folder.
 *
 * Whoever opened an issue is its session's caller, as a call's writer is, and the session is
 * theirs: on a computer shared by a team, a teammate with an agent account here has their own agent
 * answer it, on their accounts ({@link calledHere}); anyone else, the project's own agent, as the
 * account sessions use; someone who is none of this OpenAgent's people as the session's guest.
 * An issue one of OpenAgent's accounts opened is whoever's added the account ({@link adderOf}), its
 * session's record naming the account; the scheduler's own when nobody is known (#3199).
 */

/** How many of the issues, and of the discussions, opened last a look reads: more than open in the seconds between two looks. */
export const ISSUES_LIMIT = 20

/** The cheap question, REST's: did an issue or a pull request change, which is its last change. */
const CHANGED = 'repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1'

/** How long a read that found no new issue holds, when nothing changed. */
export const ISSUES_READ_EVERY_MS = 5 * 60_000

/**
 * What the cheap question last answered, by its ETag, the discussion that had changed last, when the last read found no new issue, the 👀 this check put on the
 * issues that wait for a session, as `<address> <login>`, and those it put on their openers' comments, by GitHub's ids (`heard`);
 * and since when each of these issues waits (`waiting`).
 */
interface Looked {
  etag?: string
  discussion?: string
  noneAt?: number
  seen?: string[]
  heard?: string[]
  waiting?: Waiting[]
}

/** An issue or a discussion that has this check's 👀 and waits for its session. */
interface Waiting {
  /** Its address. */
  for: string
  /** What it is, by its box in Settings › Auto reply. */
  box: New
  /** The account whose 👀 it is: none, the account sessions use. */
  as?: string
  /** Since when, epoch ms. */
  at: number
  /** What has the 👀, by GitHub's ids: the issue, and its opener's comments in it. */
  words: string[]
  /** Whoever opened it was told that no agent started yet. */
  said?: true
  /** GitHub refused that notice: when it is posted again. */
  sayAt?: number
}

async function readLooked(path: string | undefined): Promise<Looked> {
  if (path === undefined) return {}
  const read = await readFile(path, 'utf8').then(text => JSON.parse(text) as Looked, () => ({}) as Looked)
  return { ...(typeof read.etag === 'string' ? { etag: read.etag } : {}), ...(typeof read.discussion === 'string' ? { discussion: read.discussion } : {}), ...(typeof read.noneAt === 'number' ? { noneAt: read.noneAt } : {}), ...(Array.isArray(read.seen) ? { seen: read.seen } : {}), ...(Array.isArray(read.heard) ? { heard: read.heard } : {}), ...(Array.isArray(read.waiting) ? { waiting: read.waiting } : {}) }
}

async function writeLooked(path: string | undefined, looked: Looked): Promise<void> {
  if (path === undefined) return
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(looked))
}

/** What a look reads of the issues, or of the discussions, opened last. */
const OPENED = `(states: OPEN, first: ${ISSUES_LIMIT}, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes {
        id number title url createdAt body author { login } authorAssociation
        reactions(content: EYES, last: 20) { nodes { user { login } } }
        comments(last: 30) { nodes { id url body author { login } authorAssociation } }
      }
    }`

const QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues${OPENED}
    discussions${OPENED}
  }
}`

/**
 * What became of an issue or a discussion that waited for a session and is none to answer any more, no session being for it: an agent `answered`
 * it, it was `taken` by a maintainer, an agent elsewhere, or closed, or it is `gone`. It is `called` when a call in it, of one of `callable`,
 * starts its session, and `waits` still when it only left the ones opened last, or a person switched auto reply off for it.
 */
async function becameOf(gh: GhRunner, repo: string, { for: url }: Waiting, agents: readonly string[], callable: readonly string[], ours: readonly string[]): Promise<'answered' | 'taken' | 'gone' | 'called' | 'waits'> {
  const { kind, number } = placeOf(url)!
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { issue: ${kind}(number: ${number}) { body closed author { login } reactions(content: EYES, last: 20) { nodes { user { login } } } comments(last: 30) { nodes { body author { login } authorAssociation } } } } }`
  const read = JSON.parse(await gh(['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${query}`], repo)) as { data?: { repository?: { issue?: Node | null } } }
  const issue = read.data?.repository?.issue
  if (issue === null || issue === undefined) return 'gone'
  const written = nodes(issue['comments']).filter(comment => !isNotice(text(comment['body'])))
  if (written.some(comment => agentWrote(comment, agents))) return 'answered'
  const whose = byAgent(issue, agents) ? issueOpener(issue, agents)?.login : author(issue)
  const byOpener = (comment: Node): boolean => whose !== undefined && author(comment)?.toLowerCase() === whose.toLowerCase()
  const words = [text(issue['body']), ...written.filter(comment => maintainer(comment) || byOpener(comment)).map(comment => text(comment['body']))]
  if (words.some(said => callIn(said, callable) !== undefined)) return 'called'
  return issue['closed'] === true || takenElsewhere(issue, url, ours, whose) || written.some(comment => maintainer(comment) && !byOpener(comment)) ? 'taken' : 'waits'
}

/** The gh command line of the one read: the repository is the one the working directory is in. */
export function newThreadsArgs(): string[] {
  return ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${QUERY}`]
}

/** A new issue or discussion as the scheduler is told it: what its session is for, and its first words; for a teammate's, theirs (`by`), and the account their agent works as. */
export interface NewThread {
  for: string
  text: string
  /** Whoever opened it: the session is theirs, but for an agent's account's. None for an agent's account nobody is known to have added: the session is the scheduler's own. */
  by?: string
  /** `by` is one of OpenAgent's accounts, no person: the session is `person`'s, who added it, else this computer's own person's. */
  agent?: true
  person?: string
  gitAccount?: string
  /** Whoever opened it is none of this OpenAgent's people: the session is theirs as its guest, on this computer's accounts. */
  guest?: true
}

/** A comment whoever opened a new issue wrote in it: GitHub's id of it, its words, and, with its address, as its session is told it and owes it. */
export interface OpenerComment {
  id: string
  body: string
  owed?: Owing
}

/**
 * A new issue as the check finds it: the issue as its session owes it, a call (`call`), and the comments its opener wrote in it,
 * which its session reads with it; for a report from the dashboard, `reported`: `by` is the person it was posted for, whose write
 * access to the project is still to be asked.
 */
export interface FoundThread extends NewThread {
  box: New
  call?: Owing
  comments: OpenerComment[]
  reported?: true
}

/** The gh command line that asks whether `login` can write to the repository the working directory is in: `true` or `false`. */
export function writesArgs(login: string): string[] {
  return ['api', `repos/{owner}/{repo}/collaborators/${login}/permission`, '--jq', '.user.permissions.push']
}

type Node = Record<string, unknown>

const nodes = (value: unknown): Node[] => {
  const list = (value as { nodes?: unknown } | null | undefined)?.nodes
  return Array.isArray(list) ? list.filter((n): n is Node => typeof n === 'object' && n !== null) : []
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const author = (node: Node): string | undefined => {
  const login = (node['author'] as Node | null | undefined)?.['login']
  return typeof login === 'string' && login !== '' ? login : undefined
}
const maintainer = (node: Node): boolean => MAINTAINERS.has(String(node['authorAssociation']))
const byAgent = (node: Node, agents: readonly string[]): boolean => {
  const login = author(node)?.toLowerCase()
  return login !== undefined && agents.some(one => one.toLowerCase() === login)
}
/** A comment an agent wrote: by one of OpenAgent's accounts, or with an agent's mark, as an agent on another computer signs. */
const agentWrote = (node: Node, agents: readonly string[]): boolean => agentSigned(text(node['body'])) || byAgent(node, agents)

/** A 👀 on an issue, as the check's cache keeps its own. */
const eyeOf = (url: string, login: string): string => `${url} ${login.toLowerCase()}`

/** Whether an agent's account other than whoever opened the issue at `url`, or it is of (`whose`), put 👀 on it, and not this check (`ours`): an agent elsewhere took it. */
const takenElsewhere = (issue: Node, url: string, ours: readonly string[], whose: string | undefined): boolean => {
  const openers = [author(issue), whose].flatMap(login => (login !== undefined ? [login.toLowerCase()] : []))
  return nodes(issue['reactions']).some(eye => {
    const by = (eye['user'] as Node | null | undefined)?.['login']
    return typeof by === 'string' && isAgentLogin(by) && !openers.includes(by.toLowerCase()) && !ours.includes(eyeOf(url, by))
  })
}

/**
 * The issues and discussions of GitHub's answer `output` that a new session answers, oldest first, each with whoever opened it (`by`): opened after
 * `after` says for what it is, epoch ms, by
 * someone who can write to the project, one of OpenAgent's accounts among them (an agent's own issue, such as a shortcoming it
 * reports, #3093), or a report one of OpenAgent's accounts posted for a person (`reported`, `by` that person, whose write access
 * is still to be asked), none a session of `cards` is for, nor one that calls the agent, that an agent answered or took, or that a maintainer other than its opener commented on, or its opener called the agent in. `agents` are OpenAgent's GitHub accounts, by login; `people`, the logins of this OpenAgent's people;
 * `ours`, the 👀 this check put itself ({@link eyeOf}), which take nothing. Each with the comments its opener wrote in it.
 */
export function newThreads(output: unknown, cards: readonly SessionCard[], after: Readonly<Record<New, number>>, agents: readonly string[] = [], people: readonly string[] = [], ours: readonly string[] = []): FoundThread[] {
  const repository = ((output as Node | null)?.['data'] as Node | null | undefined)?.['repository'] as Node | null | undefined
  const taken = new Set(cards.flatMap(card => (typeof card.caller?.['for'] === 'string' ? [card.caller['for']] : [])))
  // GitHub lists the newest first; the scheduler gives the next free session to the first (#3090).
  const opened = (['issue', 'discussion'] as const).flatMap(kind => nodes(repository?.[`${kind}s`]).map(issue => ({ kind, issue })))
  const oldestFirst = opened.sort((a, b) => Date.parse(text(a.issue['createdAt'])) - Date.parse(text(b.issue['createdAt'])))
  return oldestFirst.flatMap(({ kind, issue }) => {
    const url = issue['url']
    const number = issue['number']
    const at = text(issue['createdAt'])
    if (typeof url !== 'string' || typeof number !== 'number' || taken.has(url)) return []
    const body = text(issue['body'])
    const calls = (words: string): boolean => callIn(words, callable(agents, people)) !== undefined
    const whose = byAgent(issue, agents) ? issueOpener(issue, agents) : undefined
    const reported = whose?.reported === true
    if (!reported && !maintainer(issue)) return []
    // An account of OpenAgent's among its people is a person's own.
    const isAgents = byAgent(issue, agents) && !reported && !byAgent(issue, people)
    const box = kind === 'discussion' ? 'discussions' : isAgents ? 'agentIssues' : 'issues'
    if (!(Date.parse(at) > after[box])) return []
    const by = whose?.reported ? whose.login : author(issue)
    if (takenElsewhere(issue, url, ours, by) || calls(body)) return []
    const opener = (node: Node): boolean => by !== undefined && author(node)?.toLowerCase() === by.toLowerCase()
    const taker = (comment: Node): boolean => (opener(comment) ? calls(text(comment['body'])) : maintainer(comment))
    // A notice of OpenAgent's own code, that no agent started yet, answers nothing.
    const written = nodes(issue['comments']).filter(comment => !isNotice(text(comment['body'])))
    if (written.some(comment => agentWrote(comment, agents) || taker(comment))) return []
    const said = (body: string): string => `@${by ?? 'someone'} on #${number}: ${body.replace(/\s+/g, ' ').trim()}`
    const comments = written.flatMap((comment): OpenerComment[] => {
      const { id, url } = comment
      if (!opener(comment) || typeof id !== 'string') return []
      const body = text(comment['body'])
      return [{ id, body, ...(typeof url === 'string' ? { owed: { url, said: said(body), id } } : {}) }]
    })
    const who = reported
      ? `reported from OpenAgent's dashboard by @${by}, who can write to the project, and posted as @${author(issue)}`
      : byAgent(issue, agents)
        ? `opened by @${by}, one of OpenAgent's accounts, which can write to the project`
        : `opened by ${by !== undefined ? `@${by}` : 'someone'}, who can write to the project`
    const title = text(issue['title'])
    const call = typeof issue['id'] === 'string' ? { call: { url, said: `@${by ?? 'someone'} opened #${number}: ${title}`, id: issue['id'] } } : {}
    return [{ for: url, text: `A new ${kind}: #${number}, "${title}" (${url}), ${who}.`, box, ...(by !== undefined ? { by } : {}), ...call, comments, ...(reported ? { reported: true as const } : {}) }]
  })
}

/** The sessions of the project at `repo`, and the sessions of elsewhere that worked on a copy of it. */
const projectSessions = async (repo: string): Promise<SessionCard[]> => [...(await listSessions(repo)), ...(await listCopiedSessions(repo))]

/** The issue a session was started for, by its address, as its record says: none for a session started for a pull request, a discussion or nothing. */
const issueFor = (card: SessionCard): string | undefined => {
  const thread = card.caller?.['for']
  return typeof thread === 'string' && /\/issues\/\d+$/.test(thread) ? thread : undefined
}

/**
 * The agents github-auto-reply assigns to issues (`issueAssignedSessions`): each session of `cards` still at work that was started
 * for an issue, a new issue or a call there, by its id. A session answering a new issue is the issue's from its start, before
 * any other plugin names it, so a plugin that keeps work by issue leaves it to that session (#2610).
 */
export function sessionsOnIssues(cards: readonly SessionCard[]): AssignedSessions[] {
  const by = new Map<string, string[]>()
  for (const card of cards) {
    const issue = issueFor(card)
    if (issue !== undefined && !isOverNow(card)) by.set(issue, [...(by.get(issue) ?? []), card.id])
  }
  return [...by].map(([issue, agents]) => ({ issue, agents }))
}

/** {@link sessionsOnIssues} of the sessions of the project at `repo`. */
export async function listSessionsOnIssues(repo: string, sessions: () => Promise<SessionCard[]> = () => projectSessions(repo)): Promise<AssignedSessions[]> {
  return sessionsOnIssues(await sessions())
}

/**
 * The new issues of the repository at `repo` that a session answers, as the reply automation's check reads them, each given its 👀 as it
 * is first told, and its opener's comments in it theirs; and owed by its session from its start, as a call is, each as it gets its 👀
 * (`owedFor`). Throws when GitHub cannot answer.
 */
export async function listNewThreads(
  repo: string,
  settings: Settings,
  deps: {
    since: string
    gh?: GhRunner
    /** `gh` acting as one of OpenAgent's accounts, none for the account sessions use: a 👀 is put as the account of the issue's session. */
    actAs?: (login: string | undefined) => Promise<GhRunner>
    /** The account sessions use, which an issue's session with no account of its own works as. */
    runsAs?: () => string | undefined | Promise<string | undefined>
    sessions?: () => Promise<SessionCard[]>
    /** OpenAgent's GitHub accounts, by login. */
    agents?: () => readonly string[]
    /** The logins of this OpenAgent's people: one of OpenAgent's accounts among them is a person's own. */
    people?: () => Promise<readonly string[]>
    /** Whose the session is for an issue one of OpenAgent's accounts opened ({@link adderOf}): none when nobody is known. */
    adder?: (agent: string) => Promise<{ person?: string } | undefined>
    /** The account an issue's opener's session works as ({@link calledHere}): none for the project's agent. */
    calledAs?: (opener: string) => Promise<string | undefined>
    now?: () => number
    /** Where the looks' cache is: the clone's `.git` folder's, else none. */
    cache?: string
    /** Auto reply in the project's repo. */
    autoReply?: () => Promise<RepoReply>
    /** The discussion that changed last, as the reply look found it ({@link lastDiscussion}). */
    lastDiscussion?: () => Promise<string | undefined>
    /** What holds back the session of the issue at `item`, its address. */
    heldBack?: (item: string) => Promise<Held | undefined>
    /** Where this computer's dashboard is. */
    dashboard?: () => Promise<string>
    log?: (line: string) => void
    /** Where what a session started for an issue will owe waits, by the issue's address and the account it works as, until the session takes it as it starts. */
    owedFor?: (thread: string, account?: string) => string
  },
): Promise<NewThread[]> {
  const gh = deps.gh ?? nodeGhRunner()
  const now = (deps.now ?? Date.now)()
  const autoReply = await (deps.autoReply ?? (() => autoReplyIn(repo, settings)))()
  const afterFor = (box: New): number => Math.max(Date.parse(deps.since), startsAfter(box, autoReply))
  const after = { issues: afterFor('issues'), agentIssues: afterFor('agentIssues'), discussions: afterFor('discussions') }
  const cache = deps.cache ?? (await lookedPath(repo, 'issues'))
  const looked = await readLooked(cache)
  // Where nothing that is opened starts a session, and nothing waits for one since before, GitHub is asked nothing.
  if (Object.values(after).every(from => from === Infinity) && looked.waiting === undefined) return []
  const question = await changedSince(gh, repo, CHANGED, looked.etag)
  const discussion = await (deps.lastDiscussion ?? (() => lastDiscussion(repo)))()
  const answers = { ...(question.etag !== undefined ? { etag: question.etag } : {}), ...(discussion !== undefined ? { discussion } : {}) }
  if (!question.changed && discussion === looked.discussion && looked.noneAt !== undefined && now - looked.noneAt < ISSUES_READ_EVERY_MS) return []
  const cards = await (deps.sessions ?? (() => projectSessions(repo)))()
  const answered = await gh(newThreadsArgs(), repo)
  const people = await (deps.people ?? (() => peopleLogins()))()
  const agents = (deps.agents ?? (() => accountLogins(accountsRoot())))()
  const candidates = newThreads(JSON.parse(answered) as unknown, cards, after, agents, people, looked.seen)
  // A report posted for a person is theirs when they can write to the project, asked of GitHub once a look for each; else nothing starts.
  const writes = new Map<string, Promise<boolean>>()
  const mayWrite = (login: string): Promise<boolean> => {
    const key = login.toLowerCase()
    if (!writes.has(key)) writes.set(key, gh(writesArgs(login), repo).then(said => said.trim() === 'true', () => false))
    return writes.get(key)!
  }
  const kept = await Promise.all(candidates.map(async issue => !issue.reported || (issue.by !== undefined && (await mayWrite(issue.by)))))
  const found = candidates.filter((_, i) => kept[i]).map(({ reported: _, ...issue }) => issue)
  const runsAs = await (deps.runsAs ?? (() => runsHere(settings)))()
  // Asked once per opener: a teammate's issue is their agent's; anyone else's, one with no agent account here too, the project's;
  // an agent's own, that account's. Whoever opened it is its session's: its guest when they are none of this OpenAgent's people. An
  // agent's own is whoever's added its account (#3199); an account among the people is a person's own, as anyone's.
  const asked = new Map<string, Promise<string | undefined>>()
  const askCalledAs = deps.calledAs ?? (opener => calledHere(settings, opener))
  const told = await Promise.all(
    found.map(async ({ by, box, comments, call, ...issue }): Promise<{ issue: NewThread; box: New; comments: OpenerComment[]; call: Owing | undefined }> => {
      if (by === undefined) return { issue, box, comments, call }
      const key = by.toLowerCase()
      const agent = agents.find(one => one.toLowerCase() === key)
      if (!asked.has(key)) asked.set(key, agent !== undefined ? Promise.resolve(agent) : askCalledAs(by))
      const login = await asked.get(key)!
      const isPerson = people.some(person => person.toLowerCase() === key)
      const guest = agent === undefined && !isPerson
      const adder = agent !== undefined && !isPerson ? await (deps.adder ?? adderOf)(agent) : undefined
      const whose = agent === undefined || isPerson ? { by } : adder && { by, agent: true as const, ...adder }
      const text = [issue.text, ...comments.flatMap(({ owed, body }) => (owed !== undefined ? [`- @${by} commented (${owed.url}):\n${body.trim()}`] : [])), ...(comments.some(({ body }) => namesSomeone(body)) ? [`\n${NAMES_A_PERSON}`] : [])].join('\n')
      return { issue: { ...issue, text, ...whose, ...(login !== undefined ? { gitAccount: login } : {}), ...(guest ? { guest: true as const } : {}) }, box, comments, call }
    }),
  )
  // Each gets its 👀 once, and the cache keeps whose it is first: the next look could not tell it from an agent's elsewhere, and
  // would leave the issue to that one. So none is put with no cache, or by an account not known. Its opener's comments get
  // theirs as the issue does, each once: one written after the issue's 👀, at the first look after it (#2886).
  // Its session owes each as it gets its 👀.
  const had = (looked.seen ?? []).filter(eye => told.some(({ issue }) => eye.startsWith(`${issue.for} `)))
  const heardBefore = (looked.heard ?? []).filter(id => told.some(({ comments }) => comments.some(comment => comment.id === id)))
  const unseen = told.flatMap(({ issue, comments, call }) => {
    const as = issue.gitAccount ?? runsAs
    // A discussion's is put by GitHub's id of it.
    const put = issueEyesArgs(issue.for) ?? (call?.id !== undefined ? seenArgs([call.id]) : undefined)
    if (cache === undefined || as === undefined || put === undefined) return []
    const eyed = had.some(eye => eye.startsWith(`${issue.for} `))
    const unheard = comments.filter(comment => !heardBefore.includes(comment.id))
    const owes = [...(eyed || call === undefined ? [] : [call]), ...unheard.flatMap(comment => (comment.owed !== undefined ? [comment.owed] : []))]
    return eyed && unheard.length === 0 ? [] : [{ issue, ...(eyed ? {} : { put, eye: eyeOf(issue.for, as) }), unheard: unheard.map(comment => comment.id), owes }]
  })
  const seen = [...had, ...unseen.flatMap(one => (one.eye !== undefined ? [one.eye] : []))]
  const heard = [...heardBefore, ...unseen.flatMap(one => one.unheard)]
  const before = new Map((looked.waiting ?? []).map(one => [one.for, one]))
  const waiting = told.flatMap(({ issue, box, comments, call }): Waiting[] => {
    if (call?.id === undefined || !seen.some(eye => eye.startsWith(`${issue.for} `))) return []
    const words = [call.id, ...comments.map(comment => comment.id)]
    return [{ ...(before.get(issue.for) ?? { for: issue.for, box, ...(issue.gitAccount !== undefined ? { as: issue.gitAccount } : {}), at: now }), words }]
  })
  const gone = (looked.waiting ?? []).filter(one => !told.some(({ issue }) => issue.for === one.for) && !cards.some(card => card.caller?.['for'] === one.for))
  const keep = async (waiting: readonly Waiting[]): Promise<void> => writeLooked(cache, { ...answers, ...(found.length === 0 ? { noneAt: now } : {}), ...(seen.length > 0 ? { seen } : {}), ...(heard.length > 0 ? { heard } : {}), ...(waiting.length > 0 ? { waiting: [...waiting] } : {}) })
  await keep([...waiting, ...gone])
  const owedFor = deps.owedFor ?? ((thread, account) => owedForPath(repo, thread, account))
  const handed = new Date(now).toISOString()
  for (const { issue, put, unheard, owes } of unseen) {
    if (owes.length > 0) await updateOwed(owedFor(issue.for, issue.gitAccount), lines => owe(lines, owes.map(line => ({ ...line, handed }))))
    const as = await (deps.actAs ?? (async () => gh))(issue.gitAccount).catch(() => undefined)
    if (as === undefined) continue
    if (put !== undefined) await as(put, repo).catch(() => undefined)
    if (unheard.length > 0) await as(seenArgs(unheard), repo).catch(() => undefined)
  }
  // What has its 👀 and no session gets what became of it, or after a while why it waits (`unanswered.ts`).
  const log = deps.log ?? (() => {})
  const asOf = async (one: Waiting): Promise<GhRunner> => (deps.actAs ?? (async () => gh))(one.as)
  const still = [...waiting]
  for (const one of gone) {
    const became = await becameOf(gh, repo, one, agents, callable(agents, people), looked.seen ?? []).catch(() => undefined)
    // Switched off since it waits: no agent is to answer it any more.
    const off = became === 'waits' && after[one.box] >= one.at
    if (became === undefined || became === 'called' || (became === 'waits' && !off)) {
      still.push(one)
      continue
    }
    const settled = await asOf(one)
      // An agent answered it, in a session no check started: a person's own. Else it is for no agent any more.
      .then(async as => {
        if (became === 'answered') await putRocket(as, one.words, repo)
        if (became === 'taken' || off) await as(unseenArgs(one.words), repo)
      })
      .then(() => true, (err: unknown) => GONE.test(errorMessage(err)) || (log(`[github-auto-reply] the 👀 on ${one.for} could not be followed up: ${errorMessage(err)}`), false))
    if (settled) await rm(owedFor(one.for, one.as), { force: true })
    else still.push(one)
  }
  const heldBack = deps.heldBack ?? (item => heldBackIn(repo, settings, item))
  const dashboard = deps.dashboard ?? (() => dashboardUrl(process.env))
  for (const [i, one] of still.entries()) {
    if (one.said || now < (one.sayAt ?? one.at + UNANSWERED_MS)) continue
    const { number } = placeOf(one.for)!
    still[i] = await asOf(one)
      .then(async as => postNotice(as, { cwd: repo, number }, [one.for], notStarted([one.for], await heldBack(one.for), `${await dashboard()}/automations`)))
      .then((): Waiting => ({ ...one, said: true }), (err: unknown): Waiting => (log(`[github-auto-reply] that no agent started on ${one.for} could not be said there: ${errorMessage(err)}`), { ...one, sayAt: now + NOTICE_AGAIN_MS }))
  }
  await keep(still)
  return told.map(({ issue }) => issue)
}
