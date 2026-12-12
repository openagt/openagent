import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import type { RunCard } from '@openagt/agent-driver'
import type { InboxLine } from '@openagt/hooks'
import { COMMENT_MARK, type GhRunner } from '@openagt/github'
import { AGENT_MARK, MAYBE_NOT_FOR_YOU, REPLY, eyesArgs, named, prose, seenArgs, takenElsewhere, unseenArgs } from './replies.js'
import { addLeft, leftPath, owe, updateOwed, type LeftLine } from './owed.js'

/**
 * A ping of one of OpenAgent's agent accounts on a repository no project of this machine reads
 * (#2758: brillout's `@brillout-agent make a PR` on nitedani/slopzero#2, a repository created that
 * day, and nothing happened): heard as a person hears it, by the account's own GitHub notifications.
 * The reply check (`replies.ts`) reads only the repository of each project the plugin is on in;
 * this watcher reads, for each agent account this machine holds, as that account, the threads it
 * takes part in that changed since its last look (`GET /notifications?participating=true`), and
 * leaves those on a project's repository to that check.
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
 * taken back, and the next look tries again.
 *
 * Once the session is there, the next words of OpenAgent's people on that thread reach it, as
 * `replies.ts` hands a project's run its callers' next words: at once while it works, a resume once
 * it ended. A call among them gets the 👀 and is owed; other words may be people talking to each
 * other, and the run is told it may leave them.
 *
 * Issues and pull requests (their conversation); a discussion's or a line comment's ping is not
 * read. New is what was written since the look before (a little before, for clocks that differ),
 * and each word is heard once: what was heard is kept by GitHub's id, never by the notification's
 * read state, which a person reading the account's inbox changes (#2758's was read already).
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
}

/** A thread as the watcher acts on it. */
interface Heard {
  repo: string
  number: number
  url: string
  kind: 'issue' | 'pull request'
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
  accounts: Record<string, { since: string; heard: string[] }>
}

/** The watcher's hands: GitHub as each account, the sessions with no project, and starting and waking them. */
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
  /** The sessions with no project, as they stand. */
  runs: () => Promise<RunCard[]>
  /** This machine's name, as a run's record names where it ran. */
  host: string
  /** Why a session as `account` cannot start now, in words; nothing when it can. */
  notReady: (account: string) => Promise<string | undefined>
  /** Start the session: resolves once its run took it, throws when it did not. */
  start: (start: UnheardStart) => Promise<void>
  /** Hand a message to a run while it works: whether it has it. */
  hand: (run: RunCard, message: Extract<InboxLine, { kind: 'message' }> & { id: string }) => Promise<boolean>
  /** Resume an ended run with `text`, for `by`: whether its run took it (a run still held by a process does not); throws when its process refused it. */
  resume: (run: RunCard, text: string, by: string | undefined) => Promise<boolean>
  /** Where a run keeps what it owes, by its id; and where what a run started for a thread, as an account, will owe waits. */
  owed: (run: string) => string
  owedFor: (thread: string, account: string) => string
  /** Where the watcher keeps what it heard. */
  keptAt: string
  now?: () => number
  log?: (line: string) => void
}

/** The ask of a session started for a call on a repository that is no project here: its words come attached. */
export function unheardPrompt(heard: Pick<Heard, 'repo' | 'number' | 'url' | 'kind'>, by: string, account: string): string {
  const view = heard.kind === 'pull request' ? 'gh pr view' : 'gh issue view'
  return [
    `@${by} called you, @${account}, on GitHub, on ${heard.repo}#${heard.number} (${heard.url}), a repository that is no project here. Their words are below. Nobody will answer you in this session: never ask, decide yourself.`,
    '',
    `First read the whole ${heard.kind} again: \`${view} ${heard.number} -R ${heard.repo}\` for its text and \`${view} ${heard.number} -R ${heard.repo} --comments\` for its discussion${heard.kind === 'pull request' ? `, and \`gh pr diff ${heard.number} -R ${heard.repo}\`` : ''}. Look at every image in it.`,
    '',
    `Then do what the call asks. For work on the code, clone the repository into your session's folder (\`gh repo clone ${heard.repo}\`) and work there${heard.kind === 'pull request' ? `, on the pull request's branch (\`gh pr checkout ${heard.number}\`) when the call is about changing it` : ', on a branch of your own'}. Push with \`branches push\`; a push refused for want of permission: \`github fork\`, then push again. Open a pull request with \`github open\`, its body with \`Closes #${heard.number}\` when it fixes this issue.`,
    '',
    `Post on the ${heard.kind} only with \`github comment ${heard.number} --body "<text>"\`, run inside your clone, never with \`gh\`, each time a new comment. If the work will take more than about 5 minutes, first post a short comment: what you are going to do, and that you will comment there when finished. When you are done, answer there: what you did, or why you did not.`,
    '',
    `OpenAgent brings you what @${by} or a teammate of theirs writes there next, as messages, as they come: do not look for new ones on GitHub yourself.`,
  ].join('\n')
}

/** A word as a run is told it: who, where, and what. */
const wordLine = (word: Word, heard: Heard): string => `- @${word.by} ${word.opened ? 'opened' : 'commented on'} ${heard.repo}#${heard.number} (${word.url}):\n${word.body}`

/** A word on one line, as a run's owed list shows it. */
const said = (word: Word, heard: Heard): string => `@${word.by} on ${heard.repo}#${heard.number}: ${word.body.replace(/\s+/g, ' ').trim()}`

const sameLogin = (a: unknown, b: unknown): boolean => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

type Node = Record<string, unknown>
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
const loginOf = (node: Node): string | undefined => text((node['user'] as Node | null | undefined)?.['login'])

/** The issue or pull request a notification is about, by its API address; none for anything else (a discussion, a release, a commit). */
function subjectOf(notification: Node): { repo: string; number: number } | undefined {
  const subject = notification['subject'] as Node | null | undefined
  const type = subject?.['type']
  if (type !== 'Issue' && type !== 'PullRequest') return undefined
  const found = /\/repos\/([^/]+\/[^/]+)\/(?:issues|pulls)\/(\d+)$/.exec(text(subject?.['url']) ?? '')
  return found ? { repo: found[1]!, number: Number(found[2]) } : undefined
}

async function readKept(path: string): Promise<Kept> {
  const read = await readFile(path, 'utf8').then(text => JSON.parse(text) as Partial<Kept>, () => ({}) as Partial<Kept>)
  const accounts: Kept['accounts'] = {}
  for (const [login, one] of Object.entries(typeof read.accounts === 'object' && read.accounts !== null ? read.accounts : {})) {
    if (typeof one?.since === 'string' && Array.isArray(one.heard)) accounts[login.toLowerCase()] = { since: one.since, heard: one.heard.filter(id => typeof id === 'string') }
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
 * look before, and what OpenAgent's people wrote there since, heard ({@link unheard}'s rules). An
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
      kept.accounts[key] = { since: new Date(now).toISOString(), heard: [] }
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

/** One account's look: what it heard, and from when the next look reads. */
async function lookAs(account: string, was: Kept['accounts'][string], { deps, now, people, covered, log }: Look): Promise<Kept['accounts'][string]> {
  const gh = await deps.ghAs(account)
  const heard = new Set(was.heard)
  const listed = JSON.parse(await gh(['api', `notifications?all=true&participating=true&per_page=50&since=${was.since}`], homedir())) as unknown
  const threads = new Map<string, { repo: string; number: number }>()
  for (const notification of Array.isArray(listed) ? (listed as Node[]) : []) {
    const subject = subjectOf(notification)
    if (subject === undefined || covered.has(subject.repo.toLowerCase())) continue
    threads.set(`${subject.repo.toLowerCase()}#${subject.number}`, subject)
  }
  // The words not heard because their session could not start now are read again at the next look.
  let next = now - SLACK_MS
  const cards = threads.size > 0 ? await deps.runs() : []
  for (const { repo, number } of threads.values()) {
    const thread = JSON.parse(await gh(['api', `repos/${repo}/issues/${number}`], homedir())) as Node
    const comments = JSON.parse(await gh(['api', `repos/${repo}/issues/${number}/comments?per_page=100&since=${was.since}`], homedir())) as unknown
    const on: Heard = {
      repo,
      number,
      url: text(thread['html_url']) ?? `https://github.com/${repo}/issues/${number}`,
      kind: thread['pull_request'] !== undefined ? 'pull request' : 'issue',
    }
    const words = [thread, ...(Array.isArray(comments) ? (comments as Node[]) : [])].flatMap((node): Word[] => {
      const id = text(node['node_id'])
      const by = loginOf(node)
      const body = text(node['body'])?.trim()
      const at = text(node['created_at'])
      const url = text(node['html_url'])
      if (id === undefined || by === undefined || body === undefined || at === undefined || url === undefined || heard.has(id)) return []
      if (Date.parse(at) <= Date.parse(was.since) || sameLogin(by, account) || body.includes(COMMENT_MARK) || body.includes(AGENT_MARK)) return []
      if (!people.some(person => sameLogin(person, by))) return []
      return [{ id, by, body, at, url, call: named(prose(body), [account]).length > 0, ...(node === thread ? { opened: true as const } : {}) }]
    })
    if (words.length === 0) continue
    const left = await hear(account, gh, on, words, cards, deps, log)
    for (const word of words) if (!left.includes(word)) heard.add(word.id)
    for (const word of left) next = Math.min(next, Date.parse(word.at) - 1000)
  }
  return { since: new Date(Math.max(next, Date.parse(was.since))).toISOString(), heard: [...heard].slice(-HEARD_KEPT) }
}

/**
 * The new words of `on` heard as `account`: handed to its session there, or a session started for
 * the calls among them. Answers the words left unheard, to be read again at the next look.
 */
async function hear(account: string, gh: GhRunner, on: Heard, words: Word[], cards: readonly RunCard[], deps: UnheardDeps, log: (line: string) => void): Promise<Word[]> {
  const session = cards
    .filter(card => card.caller?.['for'] === on.url && sameLogin(card.caller?.['gitAccount'], account) && card.caller?.['host'] === deps.host)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
  if (session === undefined) {
    // A call that names the account and is its writer's to make; anything else on a thread no session is on is talk.
    const calls: Word[] = []
    for (const word of words) if (word.call && sameLogin(await deps.calledAs(word.by, account).catch(() => undefined), account)) calls.push(word)
    if (calls.length === 0) return []
    const eyes = await gh(eyesArgs(calls.map(word => word.id)), homedir()).then(answered => takenElsewhere(JSON.parse(answered) as unknown), (): string[] => [])
    if (calls.some(word => eyes.includes(`${word.id} ${account.toLowerCase()}`))) return []
    const why = await deps.notReady(account)
    if (why !== undefined) {
      log(`[github-auto-reply] no session for @${calls[0]!.by}'s call on ${on.url} as @${account}: ${why}`)
      return calls
    }
    // The 👀 first: another machine holding the account then leaves the call.
    const ids = calls.map(word => word.id)
    await gh(seenArgs(ids), homedir()).catch(() => undefined)
    const by = calls[0]!.by
    const owedAt = new Date().toISOString()
    const owedFor = deps.owedFor(on.url, account)
    const urls = calls.map(word => word.url)
    await updateOwed(owedFor, lines => owe(lines, calls.map(word => ({ url: word.url, said: said(word, on), handed: owedAt }))))
    try {
      await deps.start({ for: on.url, account, by, prompt: unheardPrompt(on, by, account), attached: calls.map(word => wordLine(word, on)).join('\n') })
    } catch (err) {
      // Heard only once a run took it: its 👀 and what it would owe go, and the next look tries again.
      log(`[github-auto-reply] no session for @${by}'s call on ${on.url} as @${account}: ${err instanceof Error ? err.message : String(err)}`)
      await gh(unseenArgs(ids), homedir()).catch(() => undefined)
      await updateOwed(owedFor, lines => lines.filter(line => !urls.includes(line.url)))
      return calls
    }
    return []
  }
  const calls = words.filter(word => word.call)
  const talk = words.filter(word => !word.call)
  const text = [`On ${on.repo}#${on.number} (${on.url}), where you were called:`, ...words.map(word => wordLine(word, on)), ...(talk.length > 0 ? ['', MAYBE_NOT_FOR_YOU] : [])].join('\n')
  const by = words.every(word => sameLogin(word.by, words[0]!.by)) ? words[0]!.by : undefined
  const message = { kind: 'message' as const, text, id: `github-${randomUUID()}`, by: { openagent: 'scheduler' as const, row: REPLY, ...(by !== undefined ? { for: by } : {}) } }
  const went = await (session.status === 'running' ? deps.hand(session, message) : deps.resume(session, text, by)).catch((err: unknown) => {
    log(`[github-auto-reply] the words on ${on.url} did not reach session ${session.id} as @${account}: ${err instanceof Error ? err.message : String(err)}`)
    return false
  })
  if (!went) return words
  if (calls.length > 0) await gh(seenArgs(calls.map(word => word.id)), homedir()).catch(() => undefined)
  const handed = new Date().toISOString()
  await updateOwed(deps.owed(session.id), lines => owe(lines, calls.map(word => ({ url: word.url, said: said(word, on), handed }))))
  await addLeft(leftPath(deps.owed(session.id)), talk.map((word): LeftLine => ({ url: word.url, said: said(word, on), id: word.id })))
  return []
}
