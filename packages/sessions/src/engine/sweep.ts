import { readFile, stat } from 'node:fs/promises'
import { worktreeDirEntries, worktreePath } from '../folder/own-folder.js'
import { listSessionFolders, SESSION_FOLDER_STAYS, sessionFolder } from '../folder/session-folders.js'
import { dropInFolder, isInFolder } from '../folder/in-folder.js'
import { uptime } from 'node:os'
import { folderPart } from './folder-part.js'
import { sessionsHomeOf } from '@openagt/local-data'
import type { PackagePlugins } from '@openagt/plugins'
import { listSessions, type RecordDeps } from '../record-store.js'
import type { AnyDiaryLine, SessionCard } from '../record.js'
import { endLiveCard, readLiveCard, readLiveDiary } from './live-card.js'
import { lockHolder, sessionStderrPath, waitingPath } from './session-lock.js'
import { recordBranchGone, recordSession, runnerMark, startOf } from './records.js'
import { requestMerged } from './git-host.js'
import { cutOffIn, parkForRestart, queuedIn } from './restart.js'
import { detachResume } from './runner.js'
import { PAUSED_DETAIL } from './coding-agent-session.js'

/**
 * The belt (#1774): what a session's own process could not do because it died. A scheduler runs it on
 * every tick, before anything is decided, and it acts only for this computer — a pid means nothing on another.
 *
 * A checkout whose live card says `running` under a dead pid is a session that died mid-work: its
 * record is written `failed` from what it left, and the checkout is reclaimed under the branches
 * rule (a dirty tree stays). One whose leg began before this computer booted died with the computer,
 * which went down with no stop to pause it: it is recorded `paused`, as a restart leaves a session,
 * and goes on by itself, told what was cut off (`restart.ts`). A checkout whose card says the session
 * ended is one whose process died between the end and the record, or whose checkout held uncommitted work: recorded when its record
 * does not say that end yet, and reclaimed again; a session that ended `waiting` keeps its checkout for the answer, and one
 * whose branch holds work not merged yet keeps it for the message sent to it later (#2416), until
 * its work is merged: in the default branch, or its pull request merged at its git host. One that
 * committed nothing keeps it for its next message, with what it installed and built, until it has
 * had none for {@link EMPTY_KEPT_MS}. A running
 * card on the branch from this computer with no checkout behind it is a session that never started:
 * `failed` with the stderr the spawn left, else `stopped`.
 *
 * A session whose lock a live process holds is that process's: it is booting, working, recording,
 * reclaiming, or resuming, and the sweep does not touch it.
 *
 * In the sessions home, the sessions with no project, a session's folder is where its session worked: it
 * stays, whatever the session's end, and only a folder whose session's record does not say how it ended yet
 * is looked at, so the sweep does not write every session again that ever ran here.
 */

export interface SweepDeps {
  /** The modules, which know the project's git host: whether a finished session's pull request was merged there. */
  plugins: PackagePlugins
  host: string
  isAlive: (pid: number) => boolean
  now?: () => Date
  logs?: RecordDeps
  log?: (line: string) => void
  /** When this computer booted ({@link computerBooted}): none known when absent, and a session whose process died failed. */
  bootedAt?: Date
  /** Resume a session that went down with the computer, in a process of its own; {@link detachResume} when absent. */
  resume?: typeof detachResume
}

export interface SweepResult {
  /** Sessions whose record this sweep wrote, and the status it gave them. */
  recorded: { id: string; status: string }[]
  reclaimed: string[]
  kept: { id: string; reason: string }[]
}

export async function sweep(repo: string, deps: SweepDeps): Promise<SweepResult> {
  const now = deps.now ?? (() => new Date())
  const logs = deps.logs ?? {}
  const result: SweepResult = { recorded: [], reclaimed: [], kept: [] }
  const seen = new Set<string>()
  const booted = deps.bootedAt?.getTime() ?? -Infinity
  /** A session that went down with the computer goes on, as a paused one does once OpenAgent is back; one that cannot stays paused, for the next start of OpenAgent's. */
  const goOn = async (card: SessionCard, diary: readonly AnyDiaryLine[]): Promise<void> => {
    const { id } = card
    try {
      // Down before its agent took the session's own prompt: the prompt waits, with no turn to go on from (its giver is not on the record, nor its images and files: one with no words is lost).
      const untaken = card.intent && !diary.some(line => line.kind === 'start') ? { kind: 'message' as const, text: card.intent } : undefined
      await parkForRestart(repo, id, queuedIn(diary), cutOffIn(diary), untaken)
      await (deps.resume ?? detachResume)(repo, { id, inbox: true })
    } catch (err) {
      deps.log?.(`[openagent] the session ${id}, at work when the computer went down, could not go on: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const sessions = await sessionsHomeOf(repo)
  const recorded = await listSessions(repo, {}, logs)
  const entries = sessions !== undefined ? (await listSessionFolders(sessions)).map(({ id, path }) => ({ sessionId: id, path })) : await worktreeDirEntries(repo).catch(() => [])

  // Checkouts first: the live card is the truth about a session this computer started.
  for (const entry of entries) {
    let card = await readLiveCard(entry.path, entry.sessionId)
    const mark = card && runnerMark(card)
    if (!card || !mark || mark.host !== deps.host) continue
    seen.add(card.id)
    if (sessions !== undefined && card.status !== 'running' && recorded.some(session => session.id === card!.id && session.status !== 'running')) continue
    if (await lockHolder(repo, card.id, deps.isAlive)) continue
    const wentDown = card.status === 'running' && legBegan(card) < booted
    const died = card.status === 'running' && !wentDown
    if (card.status === 'running') card = wentDown ? await endLiveCard(entry.path, card, 'paused', PAUSED_DETAIL, now().toISOString(), { openagent: 'restart' }) : await endLiveCard(entry.path, card, 'failed', DIED_DETAIL, now().toISOString())
    const diary = await readLiveDiary(entry.path, card.id)
    // A record that already says this end is not written again: a
    // session that waits for its answer is here at every tick, as is one whose checkout holds work.
    const ended = card
    if (!recorded.some(session => session.id === ended.id && session.status === ended.status && session.endedAt === ended.endedAt)) {
      const written = await recordSession(repo, card, diary, logs)
      if (written.ok) result.recorded.push({ id: card.id, status: card.status })
      if (written.ok && wentDown) await goOn(card, diary)
      // A message sent since its process died waits: no session could take it while its record said it worked.
      const waits = died && (await readFile(waitingPath(repo, card.id), 'utf8').catch(() => '')) !== ''
      if (written.ok && waits) await (deps.resume ?? detachResume)(repo, { id: card.id, inbox: true }).catch((err: unknown) => deps.log?.(`[openagent] the message sent to the session ${card!.id} could not go on with it: ${err instanceof Error ? err.message : String(err)}`))
    }
    if (sessions !== undefined) {
      result.kept.push({ id: card.id, reason: card.status === 'waiting' || card.status === 'paused' ? card.status : SESSION_FOLDER_STAYS })
      continue
    }
    // A session waiting for its answer, or paused while OpenAgent restarted, goes on in its checkout.
    if (card.status === 'waiting' || card.status === 'paused') {
      result.kept.push({ id: card.id, reason: card.status })
      continue
    }
    // One that worked in the project's folder has no checkout to judge, and what it did there is the person's: its own
    // folder, with its record saved by now, goes once it has had no message for a while.
    if (await isInFolder(repo, entry.sessionId)) {
      const saved = recorded.some(session => session.id === ended.id && session.status === ended.status && session.endedAt === ended.endedAt)
      if (saved && !endedLately(card, now()) && (await dropInFolder(repo, entry.sessionId, 'unused'))) result.reclaimed.push(card.id)
      else result.kept.push({ id: card.id, reason: 'next-message' })
      continue
    }
    const pr = card.pr
    const reclaimed = (await folderPart(deps.plugins)?.release({
      id: entry.sessionId,
      project: { dir: repo },
      checkout: entry.path,
      ...startOf(card),
      keepEmpty: endedLately(card, now()),
      // The record's request is its branch's: a checkout left on another branch has none to ask about.
      merged: async (branch, tip) => pr !== undefined && branch === card.branch && askedNow(repo, card.id, now()) && requestMerged(deps.plugins, repo, branch, pr.number, tip),
      copies: false,
    })) ?? { reclaimed: false, reason: 'the module git-branches, which made its checkout, is not here' }
    if (reclaimed.reclaimed) {
      result.reclaimed.push(card.id)
      await recordBranchGone(repo, card, diary, reclaimed.deleted, logs)
    } else result.kept.push({ id: card.id, reason: reclaimed.reason })
  }

  // Then the records: a running card of this computer's with nothing on disk never started.
  for (const card of recorded) {
    if (card.status !== 'running' || seen.has(card.id)) continue
    const mark = runnerMark(card)
    if (!mark || mark.host !== deps.host) continue
    if (await lockHolder(repo, card.id, deps.isAlive)) continue
    if (await checkoutExists(sessions !== undefined ? sessionFolder(sessions, card.id) : worktreePath(repo, card.id))) continue // a checkout with no live card yet: the session is opening it
    // `failed` with the last of the stderr its spawn left, else `stopped`: gone, saying nothing.
    const stderr = (await readFile(sessionStderrPath(repo, card.id), 'utf8').catch(() => '')).trim()
    const status = stderr ? 'failed' : 'stopped'
    const detail = stderr ? `the session's process ended unexpectedly before the session started: ${stderr.split('\n').slice(-5).join('\n')}` : "the session's process ended before the session had a folder"
    const at = now().toISOString()
    const ended: SessionCard = { ...card, status, endedAt: at }
    const written = await recordSession(repo, ended, [{ kind: 'ended', status, detail, at }], logs)
    if (written.ok) result.recorded.push({ id: card.id, status })
  }
  return result
}

/**
 * How long the checkout of a session that committed nothing is kept once its last turn ended: a message
 * sent to it in that time goes on with what it installed and built, the files git ignores.
 */
export const EMPTY_KEPT_MS = 7 * 24 * 60 * 60_000

/** Whether a session's last turn ended less than {@link EMPTY_KEPT_MS} ago; a card that says no end is taken as ended now. */
function endedLately(card: SessionCard, now: Date): boolean {
  const ended = card.endedAt === undefined ? NaN : Date.parse(card.endedAt)
  return Number.isNaN(ended) || now.getTime() - ended < EMPTY_KEPT_MS
}

/** How long a kept checkout's request is left alone once its git host was asked whether it merged: the sweep runs every minute, for every kept checkout. */
const MERGED_ASKED_EVERY_MS = 5 * 60_000

/** When each kept checkout's request was last asked about, in this process, by project and session. */
const mergedAsked = new Map<string, number>()

/** Whether the session's request is asked about now: not asked for {@link MERGED_ASKED_EVERY_MS}; noted as asked. */
function askedNow(repo: string, id: string, now: Date): boolean {
  const key = `${repo}\0${id}`
  const last = mergedAsked.get(key)
  if (last !== undefined && now.getTime() - last < MERGED_ASKED_EVERY_MS) return false
  mergedAsked.set(key, now.getTime())
  return true
}

/** When this computer booted, by the clock less its uptime. */
export function computerBooted(): Date {
  return new Date(Date.now() - uptime() * 1000)
}

/** When the session's leg began: its turn's start, else its own; never, for a card that says neither. */
function legBegan(card: SessionCard): number {
  const began = Date.parse(card.turnStartedAt ?? card.startedAt)
  return Number.isNaN(began) ? Infinity : began
}

/** The detail of a session whose process died mid-work. */
const DIED_DETAIL = "the session's process ended unexpectedly"

async function checkoutExists(path: string): Promise<boolean> {
  return stat(path).then(s => s.isDirectory(), () => false)
}
