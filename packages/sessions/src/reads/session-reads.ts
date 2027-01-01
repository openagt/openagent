import { execFile } from 'node:child_process'
import { worksInFolder, type WorksIn, type GitBranchesFacts } from '../folder/branches-options.js'
import { worktreeDirEntries, worktreePath } from '../folder/own-folder.js'
import { listSessionFolders, sessionFolder } from '../folder/session-folders.js'
import { publishedBranch, worktreeBranch } from '@openagt/git'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isInFolder } from '../folder/in-folder.js'
import type { CopyPullRequest, PullRequest } from '../pull-request.js'
import type { GitHostFacts } from '../on-git-host.js'
import type { SessionFacts, SessionStatus, SessionSummary, SessionsWanted } from '../session-summary.js'
import type { SessionOptions } from '../session-options.js'
import { sessionsHomeOf } from '@openagt/local-data'
import { contextCapOf } from '../context-cap.js'
import { logCardFile, logDiaryFile, type CodingAgent } from '@openagt/agent-driver'
import { byGivenName } from '../given-name.js'
import { isCommitId, isSessionId, parseSessionCard, startOfId, type AnyDiaryLine, type SessionCard } from '../record.js'
import { fromDiaryLine } from './session-events.js'
import { findSession, findSessions, keptSessions, readDiary } from '../record-store.js'
import { liveDir, readLiveDiary } from '../engine/live-card.js'
import { lasting } from '../engine/records.js'
import type { SessionFeedEvent } from '../log/stream.js'
import { partialReader, tailSessionEvents, type TailTarget } from './events-tail.js'

// What this computer's host answers of its sessions (`list`, `events`): read off the
// files agent-driver writes, the live card and diary in a working session's checkout and the session's
// record in the project's data. A read never writes: a session whose process died is closed by the
// sweep (`engine/sweep.ts`), not by whoever reads it.

/** A session's own folder while it has one: its checkout of the project, the folder in its place of a session that works in the project's own (git-branches' `in-folder.ts`), or a session's folder. It holds its live record. */
export interface OwnFolder {
  id: string
  path: string
  /** The branch it has out now, for a checkout of the project. */
  branch?: string
}

/**
 * A session's card as it stands: its live card's facts over its record's, fact by fact, so a fact only
 * the record learned stays (the pull request a press opened once the session's process was gone), and
 * the name a person gave the session is its record's ({@link byGivenName}). The
 * one merge of the two: a resumed session has a record from its first leg and works again, and the
 * record alone would show it ended.
 */
export function standing(record: SessionCard | undefined, live: SessionCard | undefined): SessionCard | undefined {
  if (!live) return record
  if (!record) return live
  const pr = live.pr ?? record.pr
  return byGivenName({ ...record, ...live, ...(pr ? { pr } : {}), caller: { ...record.caller, ...live.caller } }, record)
}

/**
 * The folders a project's sessions work in now: each checkout under its `.branches/`, at the branch it
 * has out while git can read it there, or each session's folder in the sessions home. A checkout
 * git cannot read (its clean-up is removing it) is still its session's folder.
 */
export async function sessionFolders(dir: string): Promise<OwnFolder[]> {
  const home = await sessionsHomeOf(dir)
  if (home !== undefined) return listSessionFolders(home)
  return Promise.all(
    (await worktreeDirEntries(dir)).map(async entry => {
      const branch = await worktreeBranch(entry.path).catch(() => undefined)
      return { id: entry.sessionId, path: entry.path, ...(branch !== undefined ? { branch } : {}) }
    }),
  )
}

/** The session's folder while it is there: see {@link sessionFolders}. */
export async function folderOf(dir: string, id: string): Promise<OwnFolder | undefined> {
  const home = await sessionsHomeOf(dir)
  const path = home !== undefined ? sessionFolder(home, id) : worktreePath(dir, id)
  if (!(await stat(path).then(found => found.isDirectory(), () => false))) return undefined
  const branch = home !== undefined ? undefined : await worktreeBranch(path).catch(() => undefined)
  return { id, path, ...(branch !== undefined ? { branch } : {}) }
}

/** Where the session of `card` works, as it was started: in the project's own folder, or on a branch of its own. */
export function workedIn(card: Pick<Partial<SessionCard>, 'caller'>): WorksIn {
  const options = card.caller?.['options']
  return isOptions(options) && worksInFolder(options) ? 'folder' : 'branch'
}

/**
 * The session's own folder while its work, or its live record, is there: a session's folder, the folder of a
 * session that works in the project's own, or a checkout of the project with a `.git` of its own; without one, git in that folder would read the project's own checkout, and its
 * branch would pass for the session's.
 */
export async function ownFolder(dir: string, id: string): Promise<OwnFolder | undefined> {
  const folder = await folderOf(dir, id)
  if (!folder || ((await sessionsHomeOf(dir)) === undefined && !(await isInFolder(dir, id)) && !(await hasGit(folder)))) return undefined
  return folder
}

/** Whether a session's folder in a project has a `.git` of its own: one git read its branch in does. */
async function hasGit(folder: OwnFolder): Promise<boolean> {
  return folder.branch !== undefined || stat(join(folder.path, '.git')).then(() => true, () => false)
}

/**
 * The folder the work of the session of `card` is in while that is there (`SessionSummary.checkout`), `folder` its own:
 * the project's, `dir`, for a session that works there; else its checkout, or its session's folder in the sessions home (`sessions`).
 */
async function workFolder(dir: string, inSessionsHome: boolean, card: SessionCard, folder: OwnFolder | undefined): Promise<string | undefined> {
  if (!inSessionsHome && workedIn(card) === 'folder') return dir
  return folder && (inSessionsHome || (await hasGit(folder))) ? folder.path : undefined
}

/** A session's live card, in its folder while it works there; none when it has none, whatever tool wrote it. */
export async function liveCard(folder: string, id: string): Promise<SessionCard | undefined> {
  const raw = await readFile(join(liveDir(folder), logCardFile(id)), 'utf8').catch(() => undefined)
  return raw === undefined ? undefined : parseSessionCard(raw)
}

/**
 * A session's card as it stands while it works: its record's, with the live card in its folder over it
 * ({@link standing}). A first leg's record is the marker written as it started until it ends, which
 * names no branch yet: a reader that tells a session by its branch reads this one. `dir` is where the
 * project's sessions work, or the sessions home. A session that does not work is its record.
 */
export async function workingCard(dir: string, card: SessionCard): Promise<SessionCard> {
  if (card.status !== 'running') return card
  const folder = await folderOf(dir, card.id)
  return (folder && standing(card, await liveCard(folder.path, card.id))) ?? card
}

/** What reading this computer's sessions works with. */
export interface SessionReadsDeps {
  /** This computer's name, as the cards of its sessions say it. */
  here: string
  isAlive: (pid: number) => boolean
  /** The coding agents, which say how one of their sessions is picked back up. */
  agents: () => Promise<readonly CodingAgent[]>
}

/** A record as a list reads it: with the person it is kept under. */
type Listed = SessionCard & { person?: string }

/**
 * A project's sessions, newest first, each as it stands: the ones with a folder, their live card over
 * their record, and the recorded ones, but those an earlier OpenAgent ran elsewhere (GitHub Actions,
 * Claude Code on the web). Asked for some by their ids, no other session is read: a session's
 * page asks for its one session every few seconds, in a project that keeps hundreds.
 */
export async function listedSessions(dir: string, project: string | undefined, wanted: SessionsWanted, deps: SessionReadsDeps): Promise<SessionSummary[]> {
  const ids = wanted.ids && [...new Set(wanted.ids)].filter(isSessionId).sort()
  const since = wanted.since !== undefined ? Date.parse(wanted.since) : undefined
  return (await sessionsRead(dir, project, ids, deps)).filter(session => since === undefined || Date.parse(session.startedAt) >= since)
}

/**
 * The lists being read, by the folder and the project they are of, and the sessions they name. A page asks a
 * project's sessions a dozen times at once (its list, each module's rows of it, what waits on the
 * person), and each of them read every checkout and every card again: the session page's batch
 * made 7,000 file calls and 2,160 process checks, on OpenAgent's one thread.
 */
const reading = new WeakMap<SessionReadsDeps, Map<string, Promise<SessionSummary[]>>>()

/** A session was changed from here (started, told something, stopped, deleted): a list asked from now on is read after it. */
export function sessionsChangedHere(deps: SessionReadsDeps): void {
  reading.delete(deps)
}

/** The sessions of `dir` ({@link readSessions}): a list asked while one of the same sessions is being read is answered by that read. */
function sessionsRead(dir: string, project: string | undefined, ids: readonly string[] | undefined, deps: SessionReadsDeps): Promise<SessionSummary[]> {
  const lists = reading.get(deps) ?? new Map<string, Promise<SessionSummary[]>>()
  reading.set(deps, lists)
  const key = JSON.stringify([dir, project, ids])
  const being = lists.get(key)
  if (being) return being
  const read = readSessions(dir, project, ids, deps).finally(() => {
    if (lists.get(key) === read) lists.delete(key)
  })
  lists.set(key, read)
  return read
}

/** Every session of `dir`, or the ones `ids` names alone. */
async function readSessions(dir: string, project: string | undefined, ids: readonly string[] | undefined, deps: SessionReadsDeps): Promise<SessionSummary[]> {
  const folders = ids ? (await Promise.all(ids.map(id => folderOf(dir, id)))).filter(folder => folder !== undefined) : await sessionFolders(dir).catch((): OwnFolder[] => [])
  const [records, agents] = await Promise.all([ids ? findSessions(dir, ids).catch((): Listed[] => []) : keptSessions(dir, folders.map(folder => folder.id)), deps.agents().catch((): CodingAgent[] => [])])
  const byId = new Map<string, { card: Listed; folder?: OwnFolder }>()
  for (const card of records) if (!ranElsewhere(card)) byId.set(card.id, { card })
  for (const folder of folders) {
    const recorded = byId.get(folder.id)?.card
    const card = standing(recorded, await liveCard(folder.path, folder.id))
    if (card) byId.set(folder.id, { card: { ...card, ...(recorded?.person !== undefined ? { person: recorded.person } : {}) }, folder })
  }
  const sessions = [...byId.values()]
  // A session of this computer's that has no record yet is its project's git user's, as its record will be.
  const unkept = (card: Listed): boolean => card.person === undefined && card.caller?.['host'] === deps.here
  const person = sessions.some(({ card }) => unkept(card)) ? await gitUserOf(dir) : undefined
  const inSessionsHome = (await sessionsHomeOf(dir)) !== undefined
  const summaries = await Promise.all(
    sessions.map(async ({ card, folder }) => summaryOf(unkept(card) && person !== undefined ? { ...card, person } : card, { project, branch: folder?.branch, checkout: await workFolder(dir, inSessionsHome, card, folder), agents, deps })),
  )
  return summaries.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
}

/** Whether a record is of a session that ran elsewhere than on a person's computer, as an earlier OpenAgent could have it: its record names where. */
function ranElsewhere(card: SessionCard): boolean {
  const target = card.caller?.['target']
  return typeof target === 'string' && target !== 'local'
}

/** How long a project's git user is trusted before git is asked again. */
const GIT_USER_KEPT_MS = 60_000
const gitUsers = new Map<string, { person?: string; until: number }>()

/** Whom git commits as in the project, as the sessions' records are kept under it: its email, lowered. */
async function gitUserOf(dir: string): Promise<string | undefined> {
  const known = gitUsers.get(dir)
  if (known && known.until > Date.now()) return known.person
  const said = await new Promise<string>(resolve => execFile('git', ['config', 'user.email'], { cwd: dir, timeout: 10_000 }, (err, out) => resolve(err ? '' : String(out).trim().toLowerCase())))
  gitUsers.set(dir, { ...(said ? { person: said } : {}), until: Date.now() + GIT_USER_KEPT_MS })
  return said || undefined
}

/** A field of a card's `caller` that is a string. */
function text(card: SessionCard, key: string): string | undefined {
  const value = card.caller?.[key]
  return typeof value === 'string' ? value : undefined
}

/** The pull requests a card's `caller` keeps, as far as they are pull requests. */
function pullRequests(value: unknown): PullRequest[] | undefined {
  if (!Array.isArray(value)) return undefined
  const prs = value.flatMap(pr => (pr && typeof pr === 'object' && typeof pr.number === 'number' && typeof pr.url === 'string' ? [{ number: pr.number as number, url: pr.url as string }] : []))
  return prs.length > 0 ? prs : undefined
}

/** The pull requests of a session's copies, as its card keeps them, by the copy's name; what is no such request is left out. */
export function copyPullRequests(value: unknown): CopyPullRequest[] | undefined {
  if (!Array.isArray(value)) return undefined
  const prs = value.flatMap(pr => (pr && typeof pr === 'object' && typeof pr.repo === 'string' && typeof pr.number === 'number' && typeof pr.url === 'string' ? [{ repo: pr.repo as string, number: pr.number as number, url: pr.url as string, ...(typeof pr.branch === 'string' ? { branch: pr.branch as string } : {}) }] : []))
  return prs.length > 0 ? prs : undefined
}

/** Where a summary is read: the project it is in, the branch the session's own folder has out and the folder its work is in ({@link workFolder}) while it has them, the coding agents, and this computer. */
interface SummaryAt {
  project: string | undefined
  branch: string | undefined
  checkout: string | undefined
  agents: readonly CodingAgent[]
  deps: Pick<SessionReadsDeps, 'here' | 'isAlive'>
}

/** The options a record keeps under `caller`, when they are a slice per module. */
function isOptions(options: unknown): options is SessionOptions {
  return options !== null && typeof options === 'object' && !Array.isArray(options)
}

/**
 * A session's card as a list has it: the record's own fields, where its work is (its branch, the one
 * it started from, its pull requests), and what its writer kept under `caller` that a page shows
 * (its options, its facts, the computer it ran on, its agent's session).
 */
/**
 * A session's options as its box says them: as it was asked, and where it was asked no agent, model or
 * effort, the ones it ran on (the coding agent's own default model, by its name): a session's model
 * button says what ran, never nothing. Its repos and its Context are the ones its record says it has
 * now: the repos it started with, and the ones it took in while it went on (a repo given with a
 * message, or a project its agent brought in with `add`); the Context it started with, or the one a
 * message gave it since; and so its model and effort, once a message picked others, and the
 * coding agent's account it is on. Its options,
 * written at its start, say none of these.
 */
function withRan(options: SessionOptions | undefined, card: Listed): { options?: SessionOptions } {
  const ran = { ...(card.driver !== undefined ? { driver: card.driver } : {}), ...(card.model !== undefined ? { model: card.model } : {}), ...(card.effort !== undefined ? { effort: card.effort } : {}) }
  const { repos: has, context, picked } = lasting(runnerMarkOf(card))
  // A model or an effort a message picked since is what it goes on with: the ones it was asked at its start no longer hold, and the record's are the ones it runs.
  const { model: _model, effort: _effort, ...rest } = options?.['agent-driver'] ?? {}
  const asked = picked !== undefined ? { ...rest, ...picked } : (options?.['agent-driver'] ?? {})
  // The account it is on is the one its record says: the one it started on until a limit, or a message, moved it on.
  const agent = { ...ran, ...asked, ...(card.account !== undefined ? { account: card.account } : {}), ...(context !== undefined ? { context } : {}) }
  const branches = has !== undefined && has.length > 0 ? { ...options?.['git-branches'], repos: has } : options?.['git-branches']
  const merged = { ...options, ...(Object.keys(agent).length > 0 ? { 'agent-driver': agent } : {}), ...(branches !== undefined ? { 'git-branches': branches } : {}) }
  return Object.keys(merged).length > 0 ? { options: merged } : {}
}

/** The mark the session's own tool keeps on its record, as far as it is one: nothing for any other. */
function runnerMarkOf(card: Listed): Record<string, unknown> {
  const mark = card.caller?.['runner']
  return mark !== null && typeof mark === 'object' && !Array.isArray(mark) ? (mark as Record<string, unknown>) : {}
}

function summaryOf(card: Listed, at: SummaryAt): SessionSummary {
  const status: SessionStatus = card.status === 'running' ? 'working' : card.status
  const computer = text(card, 'host')
  const options = card.caller?.['options']
  // The branch the checkout has out now: the agent renames its branch as it works, and its card learns the name at the end.
  const branch = at.branch ?? card.branch
  const baseCommit = text(card, 'baseCommit')
  const landed = text(card, 'landed')
  const setAside = Array.isArray(card.caller?.['setAside']) ? (card.caller['setAside'] as unknown[]).filter(isCommitId) : []
  const branches: GitBranchesFacts = { ...(baseCommit !== undefined ? { baseCommit } : {}), ...(landed !== undefined ? { landed } : {}), ...(setAside.length > 0 ? { setAside } : {}) }
  const account = text(card, 'gitAccount')
  const earlierPrs = pullRequests(card.caller?.['earlierPrs'])
  const copyPrs = copyPullRequests(card.caller?.['copyPrs'])
  const github: GitHostFacts = account !== undefined ? { account } : {}
  // The branch the session was told to start from, as the options it was started with name it: origin's, by the short name (`origin/develop`).
  const told = isOptions(options) ? options['git-branches']?.base : undefined
  const published = typeof told === 'string' ? publishedBranch(told) : undefined
  const base = published !== undefined ? `origin/${published}` : told
  const facts: SessionFacts = { ...(Object.keys(branches).length > 0 ? { 'git-branches': branches } : {}), ...(Object.keys(github).length > 0 ? { github } : {}) }
  const codingAgentSessionId = text(card, 'codingAgentSessionId')
  const workspace = text(card, 'workspace')
  const resume = codingAgentSessionId !== undefined ? at.agents.find(agent => agent.id === card.driver)?.resumeCommand?.({ id: codingAgentSessionId, ...(workspace !== undefined ? { cwd: workspace } : {}) }) : undefined
  const pid = card.caller?.['pid']
  const ticket = (card as SessionCard & { ticket?: unknown }).ticket
  // The cap its session holds, as the session's own tool keeps its pick: a session it did not start has none.
  const mark = runnerMarkOf(card)
  const kept = lasting(mark)
  const contextCap = typeof mark['host'] === 'string' ? contextCapOf(kept.context) : undefined
  return {
    id: card.id,
    ...(at.project !== undefined ? { project: at.project } : {}),
    status,
    startedAt: card.startedAt,
    // A record from before the date was kept says when the session last went running.
    promptedAt: card.promptedAt ?? card.turnStartedAt ?? card.startedAt,
    ...(card.endedAt !== undefined ? { endedAt: card.endedAt } : {}),
    ...(card.title !== undefined ? { title: card.title } : {}),
    ...(card.caller?.['naming'] === true ? { naming: true as const } : {}),
    prompt: card.intent ?? '',
    ...(card.person !== undefined ? { person: card.person } : {}),
    ...(kept.scheduled !== undefined ? { scheduled: kept.scheduled } : {}),
    ...(kept.startedBy !== undefined ? { startedBy: kept.startedBy } : {}),
    ...(card.cost !== undefined ? { cost: card.cost } : {}),
    ...(card.contextTokens !== undefined ? { contextTokens: card.contextTokens } : {}),
    ...(card.contextWindow !== undefined ? { contextWindow: card.contextWindow } : {}),
    ...(card.status === 'running' && card.backgroundSince !== undefined ? { backgroundSince: card.backgroundSince } : {}),
    ...(contextCap !== undefined ? { contextCap } : {}),
    ...(card.driver !== undefined ? { agent: { id: card.driver, ...(card.model !== undefined ? { model: card.model } : {}), ...(card.effort !== undefined ? { effort: card.effort } : {}), ...(card.account !== undefined ? { account: card.account } : {}) } } : {}),
    ...withRan(isOptions(options) ? options : undefined, card),
    ...(branch !== undefined ? { branch } : {}),
    ...(typeof base === 'string' ? { base } : {}),
    ...(card.pr ? { pr: card.pr } : {}),
    ...(earlierPrs ? { earlierPrs } : {}),
    ...(copyPrs ? { copyPrs } : {}),
    ...(Object.keys(facts).length > 0 ? { facts } : {}),
    // A computer's name that is no name is none: a record is a file anyone with the project can write.
    ...(computer !== undefined && /^[A-Za-z0-9._-]{1,253}$/.test(computer) ? { computer } : {}),
    ...(typeof ticket === 'string' ? { ticket } : {}),
    ...(workspace !== undefined ? { workspace } : {}),
    ...(at.checkout !== undefined ? { checkout: at.checkout } : {}),
    ...(codingAgentSessionId !== undefined ? { codingAgentSession: { id: codingAgentSessionId, ...(resume !== undefined ? { resume } : {}) } } : {}),
    // Ended clean while the process its card names is alive here: it is saving the session's record and
    // cleaning up its checkout, and a row that said "done" through that read as finished with nothing coming.
    ...(card.status === 'done' && typeof pid === 'number' && computer === at.deps.here && at.deps.isAlive(pid) ? { saving: true as const } : {}),
    // Says it works, under a process of this computer's that is gone: read as it is, for the sweep to end.
    ...(card.status === 'running' && typeof pid === 'number' && computer === at.deps.here && !at.deps.isAlive(pid) ? { gone: true as const } : {}),
  }
}

/** How long after its start a session with neither a folder nor a record may still be on its way: as long as a session may take to start. */
const STARTING_MS = 30_000

/**
 * Where a session's diary is, for the tail that follows it: a file while the session has its folder, the
 * finished session's lines once it has none, or nowhere yet (`pending`: started a moment ago, or
 * resumed with its checkout on its way back, its record saying it is running). Nothing for an id
 * that is no session's.
 */
export async function diaryOf(dir: string, id: string): Promise<TailTarget<AnyDiaryLine> | undefined> {
  if (!isSessionId(id)) return undefined
  const folder = await folderOf(dir, id)
  if (folder) return { file: join(liveDir(folder.path), logDiaryFile(id)) }
  const record = await findSession(dir, id).catch(() => undefined)
  if (!record || record.status === 'running') return { pending: true }
  return { finished: (await readDiary(dir, id).catch(() => undefined)) ?? [] }
}

/** All of a session's diary as it stands: in its folder while it has one, else its record's. None for no such session. */
export async function wholeDiary(dir: string, id: string): Promise<AnyDiaryLine[]> {
  const folder = await folderOf(dir, id)
  return folder ? readLiveDiary(folder.path, id) : ((await readDiary(dir, id)) ?? [])
}

/**
 * A session's events, as its page follows them: the diary's lines from the start, read as events, the
 * end-of-replay marker once they are in, the message being written as it changes, and every line
 * after, across the diary's move from the session's checkout to its record (`events-tail.ts`). A session
 * with neither a folder nor a record, long after its start, is no session here: nothing comes.
 */
export async function* sessionEvents(dir: string, id: string, signal: AbortSignal): AsyncGenerator<SessionFeedEvent> {
  const first = await diaryOf(dir, id)
  if (first === undefined) return
  if ('pending' in first && !(await findSession(dir, id).catch(() => undefined)) && !(Date.now() - startOfId(id) <= STARTING_MS)) return
  const queue: SessionFeedEvent[] = []
  let wake: (() => void) | undefined
  const push = (event: SessionFeedEvent): void => {
    queue.push(event)
    wake?.()
  }
  const stop = tailSessionEvents<AnyDiaryLine>(
    () => diaryOf(dir, id),
    line => {
      const event = fromDiaryLine(line)
      if (event) push(event)
    },
    () => push({ kind: 'stream-sync' }),
    partialReader(partial => push({ kind: 'partial', ...partial })),
  )
  const aborted = (): void => wake?.()
  signal.addEventListener('abort', aborted, { once: true })
  try {
    while (!signal.aborted) {
      const next = queue.shift()
      if (next !== undefined) {
        yield next
        continue
      }
      await new Promise<void>(resolve => (wake = resolve))
      wake = undefined
    }
  } finally {
    signal.removeEventListener('abort', aborted)
    stop()
  }
}
