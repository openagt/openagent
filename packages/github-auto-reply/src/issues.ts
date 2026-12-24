import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { listCopiedRuns, listRuns, type RunCard } from '@openagt/agent-driver'
import { COMMENT_MARK, accountLogins, accountsRoot, calledAs, nodeGhRunner, peopleLogins, runsAccountDir, type GhRunner } from '@openagt/github'
import { AGENT_MARK, MAINTAINERS, WHOLE_READ_EVERY_MS, callIn, callable, changedSince, issueEyesArgs, issueOpener, lastLook, lookedPath, seenArgs, toSomeoneElse, type Owing, type Working } from './replies.js'
import { owe, owedForPath, updateOwed } from './owed.js'

/**
 * The new issues an agent answers within a minute or two (#2588), as the reply row's check reads them with
 * `github-auto-reply replies --since`: the row has `each`, so the scheduler starts one `/reply` run per item, its record
 * naming the issue (`for`), for whoever opened it, as for a call. The run answers it as the reply skill says, and its
 * uncertainty skill decides whether it works on it.
 *
 * Only an issue someone who can write to the project opened starts a run: only they start a session,
 * which is theirs. An outsider's issue starts nothing; once a maintainer calls the agent there,
 * the reply look starts a session, the caller's.
 *
 * New is opened since the row was switched on on this machine (`since`), and still open. Left out:
 * - an issue a run of this machine is for: answered already, or a maintainer called the agent there
 *   and the reply look started a run for it;
 * - one that calls the agent as it opens, a maintainer's `/agent` or `@` and an agent's account
 *   (not a person's own, `callable`): the reply look starts its run as for any call;
 * - one an agent answered, from this machine or another (a comment with an agent's mark), or took:
 *   someone other than whoever opened it put 👀 on it, as this check does (#2665);
 * - one an agent opened: one of OpenAgent's accounts, whatever its body says, but a report from the
 *   dashboard posted for a person, its first line naming them (`reportedBy`): that is the person's
 *   issue, answered as one they opened when they can write to the project, which GitHub is asked
 *   ({@link writesArgs}), and none else (#2973). A person may write 🤖 or paste an agent's words in
 *   their own issue, and it is still theirs to be answered;
 * - one a maintainer other than whoever opened it commented on before its run started: a person took it.
 *   Whoever opened it adding to it in a comment takes nothing, it is more of the report (#2877: #2848
 *   waited for a free run, its opener commented twice meanwhile, and no look listed it again), unless
 *   the comment calls the agent: the reply look starts that run, as for a call in the issue's text.
 *
 * Each issue it tells gets 👀 as it is first told, as the account its run works as, so whoever opened
 * it sees at once that OpenAgent saw it, also while it waits for a run (the row's cap is held, no
 * quota). It is told again at each look until then: this check's own 👀, kept in its cache, takes it
 * from no run of this machine (#2829), another agent's does. Of several that wait, the oldest is told
 * first, and takes the next free run (#3090). The comments its opener wrote in it get
 * their 👀 with it, or at the first look after they were written (#2886). Its run owes the issue and
 * those comments, as a call's run owes the call, but for a comment that begins with @ and a person,
 * which is for that person (#2597): its agent puts its 🚀 on each as it starts on it, and clears it. So it is told each, with its
 * address, as a call's run is (#3084: told the issue alone, #3080's put its 🚀 there and on neither comment).
 *
 * One GitHub call a look: the {@link ISSUES_LIMIT} issues opened last, a GraphQL read, which costs
 * the account it reads as a point of the 5000 it has an hour for everything. A look is every
 * 15 seconds, as the reply row checks, so it first asks GitHub whether any issue or pull request changed ({@link CHANGED}),
 * by the answer it last had (its ETag), free when nothing did: a new issue, a comment and a closing
 * each change one. When nothing changed since a read that found no new issue, nothing is read, but
 * every {@link ISSUES_READ_EVERY_MS}, for a 👀 an agent elsewhere put, which changes no issue. A
 * read that found one reads again at the next look, until none is left: its run is not started yet
 * (the row's cap is held), and an agent elsewhere may take it meanwhile. What the question last
 * answered, when the last read found none, and the issues and comments this check put 👀 on that wait for a run,
 * are a cache in the clone's own `.git` folder.
 *
 * Whoever opened an issue is its run's caller, as a call's writer is, and the run is
 * theirs: on a machine shared by a team, a teammate with an agent account here has their own agent
 * answer it, on their accounts ({@link calledAs}); anyone else, the project's own agent, as the
 * account runs use; someone who is none of this OpenAgent's people as the run's guest.
 *
 * While a run answers an issue it was started for, the issue is that run's: update-tickets, which brings new issues
 * across as tickets too, makes none for it ({@link answering}), or the two write one each (#2610);
 * nor is it started by what the run is answering, or will be handed ({@link answered}, #2828). So too
 * an issue any run of this machine works on, whatever started it, which the reply look hands what a
 * maintainer writes there: one that claimed its ticket, commented on it, or opened a pull request that closes it.
 */

/** How many of the issues opened last a look reads: more than open in the seconds between two looks. */
export const ISSUES_LIMIT = 20

/** The cheap question, REST's: did an issue or a pull request change, which is its last change. */
const CHANGED = 'repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1'

/** How long a read that found no new issue holds, when nothing changed. */
export const ISSUES_READ_EVERY_MS = 5 * 60_000

/**
 * What the cheap question last answered, by its ETag, when the last read found no new issue, the 👀 this check put on the
 * issues that wait for a run, as `<address> <login>`, and those it put on their openers' comments, by GitHub's ids (`heard`).
 */
interface Looked {
  etag?: string
  noneAt?: number
  seen?: string[]
  heard?: string[]
}

async function readLooked(path: string | undefined): Promise<Looked> {
  if (path === undefined) return {}
  const read = await readFile(path, 'utf8').then(text => JSON.parse(text) as Looked, () => ({}) as Looked)
  return { ...(typeof read.etag === 'string' ? { etag: read.etag } : {}), ...(typeof read.noneAt === 'number' ? { noneAt: read.noneAt } : {}), ...(Array.isArray(read.seen) ? { seen: read.seen } : {}), ...(Array.isArray(read.heard) ? { heard: read.heard } : {}) }
}

async function writeLooked(path: string | undefined, looked: Looked): Promise<void> {
  if (path === undefined) return
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(looked))
}

const QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: ${ISSUES_LIMIT}, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes {
        id number title url createdAt body author { login } authorAssociation
        reactions(content: EYES, last: 20) { nodes { user { login } } }
        comments(last: 30) { nodes { id url body author { login } authorAssociation } }
      }
    }
  }
}`

/** The gh command line of the one read: the repository is the one the working directory is in. */
export function issuesArgs(): string[] {
  return ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${QUERY}`]
}

/** A new issue as the scheduler is told it: what its run is for, and its first words; for a teammate's, theirs (`by`), and the account their agent works as. */
export interface NewIssue {
  for: string
  text: string
  /** Whoever opened it: the run is theirs. */
  by?: string
  gitAccount?: string
  /** Whoever opened it is none of this OpenAgent's people: the run is theirs as its guest, on this computer's accounts. */
  guest?: true
}

/** A comment whoever opened a new issue wrote in it: GitHub's id of it, its words, and, with its address, as its run is told it and owes it. */
export interface OpenerComment {
  id: string
  body: string
  owed?: Owing
}

/**
 * A new issue as the check finds it: the issue as its run owes it, a call (`call`), and the comments its opener wrote in it,
 * which its run reads with it; for a report from the dashboard, `reported`: `by` is the person it was posted for, whose write
 * access to the project is still to be asked.
 */
export interface FoundIssue extends NewIssue {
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
/** A comment an agent wrote: by one of OpenAgent's accounts, or with an agent's mark, as an agent on another machine signs. */
const agentWrote = (node: Node, agents: readonly string[]): boolean => {
  const body = text(node['body'])
  return body.includes(COMMENT_MARK) || body.includes(AGENT_MARK) || byAgent(node, agents)
}

/** A 👀 on an issue, as the check's cache keeps its own. */
const eyeOf = (url: string, login: string): string => `${url} ${login.toLowerCase()}`

/** Whether someone other than whoever opened the issue at `url`, or it is of (`whose`), put 👀 on it, and not this check (`ours`): an agent elsewhere took it. */
const takenElsewhere = (issue: Node, url: string, ours: readonly string[], whose: string | undefined): boolean => {
  const openers = [author(issue), whose].flatMap(login => (login !== undefined ? [login.toLowerCase()] : []))
  return nodes(issue['reactions']).some(eye => {
    const by = (eye['user'] as Node | null | undefined)?.['login']
    return typeof by === 'string' && !openers.includes(by.toLowerCase()) && !ours.includes(eyeOf(url, by))
  })
}

/**
 * The issues of GitHub's answer `output` that a new run answers, oldest first, each with whoever opened it (`by`): opened after `since` by
 * someone who can write to the project, or a report one of OpenAgent's accounts posted for a person (`reported`, `by` that
 * person, whose write access is still to be asked), none a run of `cards` is for, nor one that calls the agent, that one of OpenAgent's
 * accounts opened otherwise or an agent answered or took, or that a maintainer other than its opener commented on, or its opener called the agent in. `agents` are OpenAgent's GitHub accounts, by login; `people`, the logins of this OpenAgent's people;
 * `ours`, the 👀 this check put itself ({@link eyeOf}), which take nothing. Each with the comments its opener wrote in it.
 */
export function newIssues(output: unknown, cards: readonly RunCard[], since: string, agents: readonly string[] = [], people: readonly string[] = [], ours: readonly string[] = []): FoundIssue[] {
  const repository = ((output as Node | null)?.['data'] as Node | null | undefined)?.['repository'] as Node | null | undefined
  const taken = new Set(cards.flatMap(card => (typeof card.caller?.['for'] === 'string' ? [card.caller['for']] : [])))
  // GitHub lists the newest first; the scheduler gives the next free run to the first (#3090).
  const oldestFirst = nodes(repository?.['issues']).sort((a, b) => Date.parse(text(a['createdAt'])) - Date.parse(text(b['createdAt'])))
  return oldestFirst.flatMap(issue => {
    const url = issue['url']
    const number = issue['number']
    const at = text(issue['createdAt'])
    if (typeof url !== 'string' || typeof number !== 'number' || !(Date.parse(at) > Date.parse(since)) || taken.has(url)) return []
    const body = text(issue['body'])
    const calls = (words: string): boolean => callIn(words, callable(agents, people)) !== undefined
    const whose = byAgent(issue, agents) ? issueOpener(issue, agents) : undefined
    const reported = whose?.reported === true
    if (byAgent(issue, agents) ? !reported : !maintainer(issue)) return []
    const by = whose?.reported ? whose.login : author(issue)
    if (takenElsewhere(issue, url, ours, by) || calls(body)) return []
    const opener = (node: Node): boolean => by !== undefined && author(node)?.toLowerCase() === by.toLowerCase()
    const taker = (comment: Node): boolean => (opener(comment) ? calls(text(comment['body'])) : maintainer(comment))
    if (nodes(issue['comments']).some(comment => agentWrote(comment, agents) || taker(comment))) return []
    const said = (body: string): string => `@${by ?? 'someone'} on #${number}: ${body.replace(/\s+/g, ' ').trim()}`
    const comments = nodes(issue['comments']).flatMap((comment): OpenerComment[] => {
      const { id, url } = comment
      if (!opener(comment) || typeof id !== 'string') return []
      const body = text(comment['body'])
      return [{ id, body, ...(typeof url === 'string' ? { owed: { url, said: said(body), id } } : {}) }]
    })
    const who = reported ? `reported from OpenAgent's dashboard by @${by}, who can write to the project, and posted as @${author(issue)}` : `opened by ${by !== undefined ? `@${by}` : 'someone'}, who can write to the project`
    const title = text(issue['title'])
    const call = typeof issue['id'] === 'string' ? { call: { url, said: `@${by ?? 'someone'} opened #${number}: ${title}`, id: issue['id'] } } : {}
    return [{ for: url, text: `A new issue: #${number}, "${title}" (${url}), ${who}.`, ...(by !== undefined ? { by } : {}), ...call, comments, ...(reported ? { reported: true as const } : {}) }]
  })
}

/** The runs of the project at `repo`, and the runs of elsewhere that worked on a copy of it. */
const projectRuns = async (repo: string): Promise<RunCard[]> => [...(await listRuns(repo)), ...(await listCopiedRuns(repo))]

/** An issue a run is answering now, or works on: the issue's address, and the run's id. */
export interface Answering {
  for: string
  run: string
}

/** The issue a run was started for, by its address, as its record says: none for a run started for a pull request, a discussion or nothing. */
const issueFor = (card: RunCard): string | undefined => {
  const thread = card.caller?.['for']
  return typeof thread === 'string' && /\/issues\/\d+$/.test(thread) ? thread : undefined
}

/**
 * The issues of the runs of `cards`, each the one a run was started for (a new issue, or a call there), or the one the reply
 * look found it works on (`working`: it claimed its ticket, commented on it, or opened a pull request that closes it,
 * whatever started it), oldest run first: those that are running, and those the reply look handed words to that have not
 * gone on with them yet (`handedTo`, by id): they will in a moment (#2828).
 */
export function answering(cards: readonly RunCard[], handedTo: readonly string[] = [], working: readonly Working[] = []): Answering[] {
  const found = cards.flatMap(card => (card.status === 'running' || handedTo.includes(card.id) ? issuesOf(card, working).map(issue => ({ for: issue, run: card.id })) : []))
  return found.filter((one, i) => found.findIndex(other => other.for === one.for && other.run === one.run) === i).sort((a, b) => a.run.localeCompare(b.run))
}

/** The issues run `card` answers or works on: the one it was started for, and those the reply look found it works on (`working`). */
const issuesOf = (card: RunCard, working: readonly Working[]): string[] => {
  const issue = issueFor(card)
  return [...new Set([...(issue !== undefined ? [issue] : []), ...working.filter(w => w.run === card.id).map(w => w.for)])]
}

/** What the reply look last knew ({@link lastLook}), for the runs `cards`. */
type Look = (cards: readonly RunCard[]) => Promise<{ at?: number; handedTo: string[]; working?: Working[] }>

/** The issues of the repository at `repo` that a run of its records is answering or working on now ({@link answering}), or is handed words for. */
export async function listAnswering(repo: string, deps: { runs?: () => Promise<RunCard[]>; look?: Look } = {}): Promise<Answering[]> {
  const cards = await (deps.runs ?? (() => projectRuns(repo)))()
  const look = await (deps.look ?? (cards => lastLook(repo, cards)))(cards)
  return answering(cards, look.handedTo, look.working)
}

/**
 * An issue a run answered or worked on: the issue's address, the last such run that ended, and when it ended; and
 * when the reply look last read every thread (`lookedAt`), while it looks: a change after it, it has not seen yet.
 */
export interface Answered {
  for: string
  run: string
  endedAt: string
  lookedAt?: string
}

/**
 * How long after the reply look's last whole read it is still looking: it reads every thread at least every
 * {@link WHOLE_READ_EVERY_MS}, and at once when something changed. Longer, its row is off or its reads fail, and no
 * change reaches a run by it.
 */
export const LOOKING_MS = 2 * WHOLE_READ_EVERY_MS

/**
 * The issues the runs of `cards` that ended answered or worked on (the one a run was started for, or one the
 * reply look found it works on, `working`), each with the one that ended last, oldest run first. What changed on such an issue before its run ended is that run's own doing, its
 * comments: update-tickets counts only a change after it (#2810). Nor one the reply look has not read
 * yet, after `lookedAt`: it may be words of whoever opened the issue, or of a teammate of theirs,
 * which the look hands the run, and the run goes on with them (#2828: Rom's talk there started two
 * updates, each the seconds before the look woke the run). A change the look read and handed no run,
 * someone else's words or the issue closed, counts.
 */
export function answered(cards: readonly RunCard[], lookedAt?: string, working: readonly Working[] = []): Answered[] {
  const last = new Map<string, Answered>()
  for (const card of cards) {
    if (card.status === 'running' || card.endedAt === undefined) continue
    for (const issue of issuesOf(card, working)) {
      const kept = last.get(issue)
      if (kept === undefined || Date.parse(card.endedAt) > Date.parse(kept.endedAt)) last.set(issue, { for: issue, run: card.id, endedAt: card.endedAt, ...(lookedAt !== undefined ? { lookedAt } : {}) })
    }
  }
  return [...last.values()].sort((a, b) => a.run.localeCompare(b.run))
}

/** The issues of the repository at `repo` that a run of its records answered or worked on ({@link answered}), with when the last of them ended, and when the reply look last read them while it looks. */
export async function listAnswered(repo: string, deps: { runs?: () => Promise<RunCard[]>; look?: Look; now?: () => number } = {}): Promise<Answered[]> {
  const cards = await (deps.runs ?? (() => projectRuns(repo)))()
  const { at, working } = await (deps.look ?? (cards => lastLook(repo, cards)))(cards)
  const looking = at !== undefined && (deps.now ?? Date.now)() - at < LOOKING_MS
  return answered(cards, looking ? new Date(at).toISOString() : undefined, working)
}

/**
 * The new issues of the repository at `repo` that a run answers, as the reply row's check reads them, each given its 👀 as it
 * is first told, and its opener's comments in it theirs; and owed by its run from its start, as a call is, each as it gets its 👀
 * (`owedFor`). Throws when GitHub cannot answer.
 */
export async function listNewIssues(
  repo: string,
  deps: {
    since: string
    gh?: GhRunner
    /** `gh` acting as one of OpenAgent's accounts, none for the account runs use: a 👀 is put as the account of the issue's run. */
    actAs?: (login: string | undefined) => Promise<GhRunner>
    /** The account runs use, which an issue's run with no account of its own works as. */
    runsAs?: () => string | undefined
    runs?: () => Promise<RunCard[]>
    /** OpenAgent's GitHub accounts, by login. */
    agents?: () => readonly string[]
    /** The logins of this OpenAgent's people: one of OpenAgent's accounts among them is a person's own. */
    people?: () => Promise<readonly string[]>
    /** The account an issue's opener's run works as ({@link calledAs}): none for the project's agent. */
    calledAs?: (opener: string) => Promise<string | undefined>
    now?: () => number
    /** Where the looks' cache is: the clone's `.git` folder's, else none. */
    cache?: string
    /** Where what a run started for an issue will owe waits, by the issue's address and the account it works as, until the run takes it as it starts. */
    owedFor?: (thread: string, account?: string) => string
  },
): Promise<NewIssue[]> {
  const gh = deps.gh ?? nodeGhRunner()
  const now = (deps.now ?? Date.now)()
  const cache = deps.cache ?? (await lookedPath(repo, 'issues'))
  const looked = await readLooked(cache)
  const question = await changedSince(gh, repo, CHANGED, looked.etag)
  const etag = question.etag !== undefined ? { etag: question.etag } : {}
  if (!question.changed && looked.noneAt !== undefined && now - looked.noneAt < ISSUES_READ_EVERY_MS) return []
  const cards = await (deps.runs ?? (() => projectRuns(repo)))()
  const answered = await gh(issuesArgs(), repo)
  const people = await (deps.people ?? (() => peopleLogins()))()
  const candidates = newIssues(JSON.parse(answered) as unknown, cards, deps.since, (deps.agents ?? (() => accountLogins(accountsRoot())))(), people, looked.seen)
  // A report posted for a person is theirs when they can write to the project, asked of GitHub once a look for each; else nothing starts.
  const writes = new Map<string, Promise<boolean>>()
  const mayWrite = (login: string): Promise<boolean> => {
    const key = login.toLowerCase()
    if (!writes.has(key)) writes.set(key, gh(writesArgs(login), repo).then(said => said.trim() === 'true', () => false))
    return writes.get(key)!
  }
  const kept = await Promise.all(candidates.map(async issue => !issue.reported || (issue.by !== undefined && (await mayWrite(issue.by)))))
  const found = candidates.filter((_, i) => kept[i]).map(({ reported: _, ...issue }) => issue)
  const runsAs = (deps.runsAs ?? (() => runsAccountDir()?.login))()
  // Asked once per opener: a teammate's issue is their agent's; anyone else's, one with no agent account here too, the project's.
  // Whoever opened it is its run's: its guest when they are none of this OpenAgent's people.
  const asked = new Map<string, Promise<string | undefined>>()
  const askCalledAs = deps.calledAs ?? (opener => calledAs(opener))
  const told = await Promise.all(
    found.map(async ({ by, comments, call, ...issue }): Promise<{ issue: NewIssue; comments: OpenerComment[]; call: Owing | undefined }> => {
      if (by === undefined) return { issue, comments, call }
      const key = by.toLowerCase()
      if (!asked.has(key)) asked.set(key, askCalledAs(by))
      const login = await asked.get(key)!
      const guest = !people.some(person => person.toLowerCase() === key)
      // One written to a person is that person's (#2597): the run is not told it, and owes nothing for it.
      const itsOwn = comments.map(({ owed, ...comment }): OpenerComment => (owed !== undefined && !toSomeoneElse(comment.body, login ?? runsAs, people) ? { ...comment, owed } : comment))
      const text = [issue.text, ...itsOwn.flatMap(({ owed, body }) => (owed !== undefined ? [`- @${by} commented (${owed.url}):\n${body.trim()}`] : []))].join('\n')
      return { issue: { ...issue, text, by, ...(login !== undefined ? { gitAccount: login } : {}), ...(guest ? { guest: true as const } : {}) }, comments: itsOwn, call }
    }),
  )
  // Each gets its 👀 once, and the cache keeps whose it is first: the next look could not tell it from an agent's elsewhere, and
  // would leave the issue to that one. So none is put with no cache, or by an account not known. Its opener's comments get
  // theirs as the issue does, each once: one written after the issue's 👀, at the first look after it (#2886).
  // Its run owes each as it gets its 👀, but a comment written to a person.
  const had = (looked.seen ?? []).filter(eye => told.some(({ issue }) => eye.startsWith(`${issue.for} `)))
  const heardBefore = (looked.heard ?? []).filter(id => told.some(({ comments }) => comments.some(comment => comment.id === id)))
  const unseen = told.flatMap(({ issue, comments, call }) => {
    const as = issue.gitAccount ?? runsAs
    const put = issueEyesArgs(issue.for)
    if (cache === undefined || as === undefined || put === undefined) return []
    const eyed = had.some(eye => eye.startsWith(`${issue.for} `))
    const unheard = comments.filter(comment => !heardBefore.includes(comment.id))
    const owes = [...(eyed || call === undefined ? [] : [call]), ...unheard.flatMap(comment => (comment.owed !== undefined ? [comment.owed] : []))]
    return eyed && unheard.length === 0 ? [] : [{ issue, ...(eyed ? {} : { put, eye: eyeOf(issue.for, as) }), unheard: unheard.map(comment => comment.id), owes }]
  })
  const seen = [...had, ...unseen.flatMap(one => (one.eye !== undefined ? [one.eye] : []))]
  const heard = [...heardBefore, ...unseen.flatMap(one => one.unheard)]
  await writeLooked(cache, { ...etag, ...(found.length === 0 ? { noneAt: now } : {}), ...(seen.length > 0 ? { seen } : {}), ...(heard.length > 0 ? { heard } : {}) })
  const owedFor = deps.owedFor ?? ((thread, account) => owedForPath(repo, thread, account))
  const handed = new Date(now).toISOString()
  for (const { issue, put, unheard, owes } of unseen) {
    if (owes.length > 0) await updateOwed(owedFor(issue.for, issue.gitAccount), lines => owe(lines, owes.map(line => ({ ...line, handed }))))
    const as = await (deps.actAs ?? (async () => gh))(issue.gitAccount).catch(() => undefined)
    if (as === undefined) continue
    if (put !== undefined) await as(put, repo).catch(() => undefined)
    if (unheard.length > 0) await as(seenArgs(unheard), repo).catch(() => undefined)
  }
  return told.map(({ issue }) => issue)
}
