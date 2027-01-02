import type { Held } from '@openagt/automations'
import { errorMessage } from '@openagt/git'
import { replyToOf, writeComment, type GhRunner } from '@openagt/github'
import type { SessionCard } from '@openagt/sessions'
import { GONE } from './inbox.js'
import { placeOf } from './listed.js'
import { open, readOwed, updateOwed, type OwedLine } from './owed.js'

/**
 * No 👀 stays alone (#3469): whoever wrote what has one sees what came of it. An agent puts its 🚀 or its ❤️ as it reads it.
 * Where none does, OpenAgent's own code says so here, as the account whose 👀 it is, so also when no agent can run:
 * - An agent answered and put neither: OpenAgent puts the 🚀 ({@link settleOwed}; `issues.ts` for an issue whose answer came
 *   from a session no check started).
 * - No agent could start for {@link UNANSWERED_MS}, or an agent had it and its session ended for good with no answer: a comment
 *   says which, and why ({@link postNotice}).
 *
 * Such a comment, a notice, is no agent's word: it answers nothing, and no session wrote it. Anyone may read it, so it names no account
 * and quotes no error: those are on the dashboard, which it links.
 */

/** How long what has its 👀 waits for an agent to start before its writer is told that none did: in 179 of them, each that got its 🚀 or ❤️ with nothing holding it back had it within 5 minutes (#3469). */
export const UNANSWERED_MS = 10 * 60_000

/** How old what a session owes may be for its writer to be told of it still: an older one is past. */
const TOLD_MS = 24 * 60 * 60_000

/** How long after GitHub refused a notice it is posted again. */
export const NOTICE_AGAIN_MS = 5 * 60_000

/** What a notice ends with, hidden from readers, beside the mark of every comment of OpenAgent's. */
const NOTICE_MARK = '<!-- openagent:notice -->'

/** What a notice opens with, where an agent's comment names its model and its session. */
const FIRST = '🤖 *automated*'

/** Whether `body` is a notice: one a person quotes is theirs. */
export const isNotice = (body: string): boolean => body.split('\n').some(line => !/^\s*>/.test(line) && line.includes(NOTICE_MARK))

/** Why no agent started, by what holds it back; `automations` is the address of the dashboard's page of them, where that page says why. */
function whyHeld(held: Held | undefined, automations: string | undefined): string {
  const says = automations !== undefined ? ` [Automations](${automations}) says why.` : ''
  switch (held) {
    case 'busy':
      return 'as many agents work as may at once. One starts by itself once another is done.'
    case 'automation-limit':
      return `automations have reached their usage limit. One starts by itself once there is usage again. To start it now, press "Run now" on the \`reply\` automation${automations !== undefined ? ` in [Automations](${automations})` : ''}.`
    case 'account-limit':
      return 'every account of the agent provider has reached its limit. One starts by itself once an account has usage again.'
    case 'not-ready':
      return `the agent provider can't start, for example because it's signed out.${says}`
    case undefined:
      return `OpenAgent couldn't start one.${says}`
  }
}

/** What a notice is about, of `urls`: the thread itself, when it is among them, else each comment, linked. */
function about(urls: readonly string[]): string {
  const thread = urls.find(url => !url.includes('#'))
  if (thread !== undefined) return `this ${placeOf(thread)?.kind ?? 'issue'}`
  const [first, ...more] = urls.map((url, i) => `[${i === 0 ? 'this comment' : 'this one'}](${url})`)
  return more.length === 0 ? first! : `${[first, ...more.slice(0, -1)].join(', ')} and ${more.at(-1)}`
}

/** That no agent started yet for what is at `urls`, and why. */
export const notStarted = (urls: readonly string[], held: Held | undefined, automations: string | undefined): string => `**No agent has started on ${about(urls)} yet:** ${whyHeld(held, automations)}`

/** That an agent had what is at `urls`, and its session, at `session`, ended with no answer and cannot go on yet, and why. */
export const notGoingOn = (urls: readonly string[], held: Held | undefined, automations: string | undefined, session: string): string =>
  `**An agent read ${about(urls)}, but [its session](${session}) ended before it answered, and hasn't gone on yet:** ${whyHeld(held, automations)}`

/** That the session at `session` ended for good with no answer to what is at `urls`; `began`: whether its agent did anything. */
export function gaveNoAnswer(urls: readonly string[], status: SessionCard['status'], began: boolean, session: string): string {
  if (!began) return `**An agent was to answer ${about(urls)}, but [its session](${session}) failed before it could begin.** To try again, write a comment here.`
  const how = status === 'failed' ? 'failed' : status === 'stopped' ? 'was stopped' : 'ended'
  return `**An agent read ${about(urls)}, but [its session](${session}) ${how} before it answered.** To have it go on, write a comment here.`
}

/** Where a notice goes: the thread's number, and its repository (`owner/name`) where `cwd` is no clone of it. */
export interface NoticePlace {
  cwd: string
  number: number
  repo?: string
}

/**
 * Post a notice about what is at `urls`, as `gh`'s account: where it was written, when that is one place, such as a line comment's
 * thread, else in the conversation, as it is where GitHub takes no reply there. Answers its address; throws when GitHub refuses it.
 */
export async function postNotice(gh: GhRunner, { cwd, number, repo }: NoticePlace, urls: readonly string[], text: string): Promise<string> {
  const ghThere: GhRunner = repo === undefined ? gh : (args, at, env, input) => gh(args, at, { ...env, GH_REPO: repo }, input)
  const post = async (replyTo?: ReturnType<typeof replyToOf>): Promise<string> => (await writeComment(cwd, number, `${text}\n\n${NOTICE_MARK}`, FIRST, ghThere, replyTo)).url
  const replyTo = urls.length === 1 ? replyToOf(urls[0]!) : undefined
  return replyTo === undefined ? post() : post(replyTo).catch(() => post())
}

/** The gh command line of the 🚀 of whoever runs it on each of the words `ids`, by GitHub's ids. */
export function rocketArgs(ids: readonly string[]): string[] {
  const reactions = ids.map((id, i) => `r${i}: addReaction(input: { subjectId: ${JSON.stringify(id)}, content: ROCKET }) { clientMutationId }`)
  return ['api', 'graphql', '-f', `query=mutation { ${reactions.join(' ')} }`]
}

/** The gh command line that reads which reactions whoever runs it has on the words `ids`. */
export function reactedArgs(ids: readonly string[]): string[] {
  return ['api', 'graphql', '-f', `query=query { nodes(ids: ${JSON.stringify(ids)}) { id ... on Reactable { reactionGroups { content viewerHasReacted } } } }`]
}

/** The words of GitHub's answer to {@link reactedArgs} that have the reader's 🚀 or ❤️, by GitHub's ids. */
function reactedIn(output: unknown): Set<string> {
  const words = (output as { data?: { nodes?: unknown } } | null)?.data?.nodes
  return new Set(
    (Array.isArray(words) ? words : []).flatMap((node: { id?: unknown; reactionGroups?: unknown } | null) => {
      const groups = Array.isArray(node?.reactionGroups) ? (node.reactionGroups as { content?: unknown; viewerHasReacted?: unknown }[]) : []
      return typeof node?.id === 'string' && groups.some(group => (group.content === 'ROCKET' || group.content === 'HEART') && group.viewerHasReacted === true) ? [node.id] : []
    }),
  )
}

/** Put the 🚀 of `gh`'s account on the words `ids`. One that is gone holds nothing; any other refusal is thrown. */
export async function putRocket(gh: GhRunner, ids: readonly string[], cwd: string): Promise<void> {
  for (const id of ids) {
    await gh(rocketArgs([id]), cwd).catch((err: unknown) => {
      if (!GONE.test(errorMessage(err))) throw err
    })
  }
}

/** A session that is over: any other goes on, waiting on an answer or paused while OpenAgent restarts. */
export const isOverNow = (card: Pick<SessionCard, 'status'>): boolean => card.status === 'done' || card.status === 'stopped' || card.status === 'failed'

/** How what a session owes is settled: what its account wrote, and OpenAgent's hands on GitHub. */
export interface Settling {
  card: SessionCard
  /** Where it keeps what it owes. */
  path: string
  now: number
  /** `gh` as the account the session works as. */
  gh: () => Promise<GhRunner>
  cwd: string
  /** The repository (`owner/name`) of what it owes, where `cwd` is no clone of it. */
  repo?: string
  /** What its account wrote that answers a comment it owes, by a link to it, a quote of it, or in its thread. */
  answer: (line: OwedLine) => { at: string; url?: string } | undefined
  /** What its account wrote on the comment's thread since, which may answer it in words no rule reads; `unread` when the thread was not read. */
  since: (line: OwedLine) => { at: string; url?: string } | 'unread' | undefined
  /** Whether a look has seen the comment since it was handed: one handed by the last look may be answered in a moment. */
  looked: (line: OwedLine) => boolean
  /** Whether its agent did anything since `since`; undefined when that cannot be read. */
  acted: (since: string) => Promise<boolean | undefined>
  /** The session's address on the dashboard. */
  page: () => Promise<string>
  log: (line: string) => void
}

/**
 * Settle what a session owes still, and answer the comments it is to be woken for, once each:
 * - One its account answered is cleared, with its 🚀, which an agent may have forgotten.
 * - Of an ended session, one on whose thread its account wrote since is cleared so too: that may answer it in words no rule reads.
 * - One the session was woken for, and ended again with no answer: cleared when it has its agent's 🚀 or ❤️ and the session ended well; else
 *   its writer is told, in a notice, which clears it.
 * What GitHub refuses stays as it is, for the next look.
 */
export async function settleOwed({ card, path, now, gh, cwd, repo, answer, since, looked, acted, page, log }: Settling): Promise<OwedLine[]> {
  const before = open(await readOwed(path))
  if (before.length === 0) return []
  const clear = async (done: ReadonlyMap<string, { at: string; how: string }>): Promise<void> => {
    // Over the list as it is now: a line the agent cleared meanwhile stays as it said.
    if (done.size > 0) await updateOwed(path, lines => lines.map(line => (line.done === undefined && done.has(line.url) ? { ...line, done: done.get(line.url)! } : line)))
  }
  const ended = card.status !== 'running' && card.endedAt !== undefined
  const past = (line: OwedLine): boolean => ended && Date.parse(line.handed) < Date.parse(card.endedAt!) && looked(line)
  const recent = (line: OwedLine): boolean => now - Date.parse(line.handed) < TOLD_MS
  const answered = new Map<string, { at: string; how: string }>()
  for (const line of before) {
    const exact = answer(line)
    const loose = exact === undefined && past(line) && recent(line) ? since(line) : undefined
    const reply = exact ?? (loose === 'unread' ? undefined : loose)
    if (reply !== undefined) answered.set(line.url, { at: reply.at, how: reply.url ?? 'replied' })
  }
  if (answered.size > 0) {
    const ids = before.flatMap(line => (line.id !== undefined && answered.has(line.url) ? [line.id] : []))
    const put = await gh().then(as => putRocket(as, ids, cwd)).then(() => true, (err: unknown) => (log(`[github-auto-reply] no 🚀 could be put on what session ${card.id} answered: ${errorMessage(err)}`), false))
    if (put) await clear(answered)
  }
  const left = before.filter(line => !answered.has(line.url) && past(line))
  const wake = left.filter(line => line.woken === undefined && (since(line) === undefined || since(line) === 'unread'))
  // Woken for it, its turn since then over: nothing more comes of it by itself.
  const leg = card.turnStartedAt ?? card.startedAt
  const silent = isOverNow(card) ? left.filter(line => line.woken !== undefined && Date.parse(leg) >= Date.parse(line.woken) && recent(line) && since(line) === undefined) : []
  if (silent.length > 0) await sayNoAnswer(silent).catch((err: unknown) => log(`[github-auto-reply] session ${card.id} gave no answer on GitHub, and that could not be said there: ${errorMessage(err)}`))
  return wake

  /** Clear each of `lines`, which the session ended with: by its agent's reaction, or the notice about it. */
  async function sayNoAnswer(lines: readonly OwedLine[]): Promise<void> {
    const as = await gh()
    const at = new Date(now).toISOString()
    const ids = lines.flatMap(line => (line.id !== undefined ? [line.id] : []))
    const reacted = card.status === 'done' && ids.length > 0 ? reactedIn(JSON.parse(await as(reactedArgs(ids), cwd))) : new Set<string>()
    const has = (line: OwedLine): boolean => line.id !== undefined && reacted.has(line.id)
    await clear(new Map(lines.filter(has).map(line => [line.url, { at, how: 'its 🚀 or ❤️' }])))
    const rest = lines.filter(line => !has(line))
    const first = rest.map(line => line.handed).sort()[0]
    if (first === undefined) return
    const began = (await acted(first)) !== false
    for (const its of byThread(rest.map(line => line.url))) {
      const how = await postNotice(as, { cwd, number: its.number, ...(repo !== undefined ? { repo } : {}) }, its.urls, gaveNoAnswer(its.urls, card.status, began, await page()))
      await clear(new Map(its.urls.map(url => [url, { at, how }])))
    }
  }
}

/** Addresses on GitHub by the thread each is on. */
export function byThread(urls: readonly string[]): { number: number; urls: string[] }[] {
  const threads = new Map<string, { number: number; urls: string[] }>()
  for (const url of urls) {
    const place = placeOf(url)
    if (place === undefined) continue
    const its = threads.get(place.url) ?? { number: place.number, urls: [] }
    its.urls.push(url)
    threads.set(place.url, its)
  }
  return [...threads.values()]
}
