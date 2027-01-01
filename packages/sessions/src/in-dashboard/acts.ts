import { hostname } from 'node:os'
import { type InboxLine } from '@openagt/agent-driver'
import { personOf } from '@openagt/team'
import { worksInFolder } from '../folder/branches-options.js'
import { startedElsewhere, type LocalSessions, type SessionRef } from '../engine/host.js'
import { byField } from '../by.js'
import type { SessionOptions } from '../session-options.js'
import { asSessionName } from '../session-name.js'
import type { RpcHost } from '@openagt/ui/rpc'
import { isPublishPick, pickedAct, takesBranch, type PublishPick } from './publish-levels.js'
import { refOf } from './ref-of.js'
import { isSessionOptions } from './start.js'

// What a person does to a session on its page: Stop it, say something to it, take that back or hurry
// it, stop one task of it, rename it, delete it. Each goes to this computer's sessions (`engine/host.ts`), and
// answers in words where it could not be done. Their answer to its question is ask's (its server part).

/** What a press came to: done, or why not, in words the page shows. */
export type Done = { ok: true } | { ok: false; error: string }

/** What is read of the call: the project the session is in, and who pressed, on a computer shared by a team. */
type ActHost = Pick<RpcHost, 'project' | 'caller'>

const UNKNOWN: Done = { ok: false, error: 'unknown session' }

/** Do `act` to the session `sessionId` of the call's project: done, or why not. */
async function done(host: ActHost, sessionId: string, act: (session: SessionRef) => Promise<void>): Promise<Done> {
  const ref = await refOf(host, sessionId)
  if (!ref) return UNKNOWN
  try {
    await act(ref)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** Who pressed, as a session's log names them: nobody on a computer of one person. */
function by({ caller }: ActHost) {
  return byField(caller !== undefined ? personOf(caller) : undefined)
}

/**
 * Stop a session (the Stop button): its process asks its agent to end the turn where it is, as Esc
 * does in Claude Code; a message continues it. One still starting is stopped once its card names its
 * process. One that has nothing to stop here is answered why. Who pressed it, on a computer shared by
 * a team, goes in the session's log: a signal to its process says nothing of who sent it. Each Stop
 * sent is said in the server's log too.
 */
export function stopSession(sessions: Pick<LocalSessions, 'stop'>, host: ActHost, sessionId: string): Promise<Done> {
  return done(host, sessionId, async session => {
    await sessions.stop(session, by(host))
    console.log(`[openagent] stop: session ${sessionId}, pressed in the dashboard${host.caller !== undefined ? ` by @${host.caller.login}` : ''}`)
  })
}

/** What a person says to a session. */
export interface SessionMessage {
  sessionId: string
  /** Their own words, the next prompt of the same conversation. */
  text: string
  /** Names the message, for {@link withdrawMessage} and for the session's word that it landed. */
  id?: string
  /** Read when the turn ends, not at the agent's next step. */
  later?: boolean
  /** The images it goes with, by the names they were kept under: it may be these alone. */
  images?: string[]
  /** The files it goes with, by the names they were kept under: it may be these alone. */
  files?: string[]
  /** How far the session takes its work from these words on, when the person changed its "When it finishes". */
  publish?: PublishPick
  /** The session's options, when its box's controls changed one for these words on (a repo to copy into its folder, say). */
  options?: SessionOptions
}

/**
 * Say something to a session (#714, #1774). One that is working reads it at its next step, as Claude
 * Code's chat does, or, sent `later`, when its turn ends; one that has ended is resumed with it. A
 * message with no words, image or file is dropped. On a computer shared by a team, the line says who
 * sent it, and the session's log who changed its "When it finishes".
 */
export async function messageSession(sessions: Pick<LocalSessions, 'list' | 'note' | 'steer'>, host: ActHost, message: SessionMessage): Promise<Done> {
  const { sessionId, id, later, images = [], files = [], publish, options } = message
  const text = typeof message.text === 'string' ? message.text.trim() : ''
  // The images and the files are taken by their names, or refused, by the sessions themselves.
  if (text === '' && images.length + files.length === 0) return { ok: true }
  // Where a session works is its start's: none moves into the project's folder, nor out of it.
  if (publish !== undefined && (!isPublishPick(publish) || publish === 'folder')) return { ok: false, error: 'unknown publish level' }
  // The session's options whole, as its box holds them: a level it was started with (`publish`) goes too.
  if (options !== undefined && !isSessionOptions(options)) return { ok: false, error: 'Options are one slice per module.' }
  return done(host, sessionId, async session => {
    if (publish !== undefined) {
      const [known] = await sessions.list(session.project, { ids: [sessionId] }).catch(() => [])
      // Asked before the pick goes in its log: a message refused changes nothing.
      const elsewhere = startedElsewhere(known?.computer, hostname())
      if (elsewhere !== undefined) throw new Error(elsewhere)
      // Every level, Commit on, is for a session's own branch: one that works in the project's folder has only the person's.
      if (takesBranch(publish) && worksInFolder(known?.options)) throw new Error('This session works in the project’s folder, so “When it finishes” can’t be changed. Start a new session to use a branch.')
      // Unwritten, the pick still holds: the line carries it.
      await sessions.note(session, { act: pickedAct(publish), ...by(host) }).catch(() => {})
    }
    await sessions.steer(session, {
      kind: 'message',
      text,
      ...(publish !== undefined ? { publish } : {}),
      ...(typeof id === 'string' && id !== '' ? { id } : {}),
      ...(later === true ? { later } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(files.length > 0 ? { files } : {}),
      ...(options !== undefined ? { options } : {}),
      ...by(host),
    })
  })
}

/** Say `line`, which is no message, to a session: refused where `named`, what it names, is no word. */
function sayLine(sessions: Pick<LocalSessions, 'steer'>, host: ActHost, sessionId: string, line: InboxLine, named: unknown, refusal: string): Promise<Done> {
  if (typeof named !== 'string' || named === '') return Promise.resolve({ ok: false, error: refusal })
  return done(host, sessionId, session => sessions.steer(session, line))
}

/**
 * Take back a message sent to a working session that its agent has not read yet (Cancel and edit):
 * the person edits it instead. One the agent already read stays read.
 */
export function withdrawMessage(sessions: Pick<LocalSessions, 'steer'>, host: ActHost, { sessionId, id }: { sessionId: string; id: string }): Promise<Done> {
  return sayLine(sessions, host, sessionId, { kind: 'cancel', id }, id, 'unknown message')
}

/**
 * With `id`, send that queued message at the agent's next step. With none, hurry the messages
 * already handed over by letting the agent's current work continue in the background.
 */
export function sendMessageNow(sessions: Pick<LocalSessions, 'steer'>, host: ActHost, { sessionId, id }: { sessionId: string; id?: string }): Promise<Done> {
  return id === undefined ? done(host, sessionId, session => sessions.steer(session, { kind: 'now' })) : sayLine(sessions, host, sessionId, { kind: 'now', id }, id, 'unknown message')
}

/**
 * Stop one task of a working session (its ■): a command its agent left in the background, or a
 * subagent, by the id its driver said it by. The agent is told, and goes on.
 */
export function stopSessionTask(sessions: Pick<LocalSessions, 'steer'>, host: ActHost, { sessionId, task }: { sessionId: string; task: string }): Promise<Done> {
  return sayLine(sessions, host, sessionId, { kind: 'stop-task', task }, task, 'unknown task')
}

/** Rename a session (#3444): every list and page calls it by this name from then on, one that works too. */
export function renameSession(sessions: Pick<LocalSessions, 'rename'>, host: ActHost, { sessionId, name }: { sessionId: string; name: string }): Promise<Done> {
  const given = typeof name === 'string' ? asSessionName(name) : ''
  if (given === '') return Promise.resolve({ ok: false, error: 'Enter a name for the session.' })
  return done(host, sessionId, session => sessions.rename(session, given))
}

/**
 * Delete a session (#1032), its record and its checkout with it: the one press that destroys
 * history, so its menu asks first. Its branch and their commits stay.
 */
export function deleteSession(sessions: Pick<LocalSessions, 'delete'>, host: ActHost, sessionId: string): Promise<Done> {
  return done(host, sessionId, session => sessions.delete(session))
}
