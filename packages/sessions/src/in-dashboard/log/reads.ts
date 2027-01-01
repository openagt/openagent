import { stat } from 'node:fs/promises'
import type { SessionSummary } from '../../session-summary.js'
import { callDetail, windowBefore, windowOf, type CallDetail, type LogWindow } from '../../log/log-window.js'
import type { SessionEvent } from '../../log/session-event.js'
import type { LocalSessions, SessionRef } from '../../engine/host.js'
import { NO_WINDOW } from '../../browser.js'
import type { RpcHost } from '@openagt/ui/rpc'
import { refOf } from '../ref-of.js'
import { doingOf, type SessionDoing } from './doing.js'
import { sessionInfo, type SessionInfo } from './facts.js'

// What the pages read of a session: the part of its log they show, and what they say of it beside.
// A session that is not there reads as one with nothing: no line, no folder, nothing it is doing.

/** What is read of the call: the project the session is in. */
type ReadHost = Pick<RpcHost, 'project'>

/** Every event of the session `sessionId`, as they are now, waited for at most `within` ms; none for a session that is not there. */
async function logOf(sessions: Pick<LocalSessions, 'log'>, host: ReadHost, sessionId: string, within?: number): Promise<SessionEvent[]> {
  const ref = await refOf(host, sessionId)
  return ref ? sessions.log(ref, within).catch(() => []) : []
}

/** The end of a session's log, as its page opens on it (sessions' `log-window.ts`): its last turn or so, each call without what it printed. */
export async function logEnd(sessions: Pick<LocalSessions, 'log'>, host: ReadHost, sessionId: string): Promise<LogWindow> {
  return windowOf(await logOf(sessions, host, sessionId))
}

/**
 * The batch of a session's log before the place `before` in it, for a page whose reader scrolled up
 * to the first line it holds: whole turns, up to `upTo` when the lines the page's stream holds start
 * later than `before`.
 */
export async function logBatch(sessions: Pick<LocalSessions, 'log'>, host: ReadHost, { sessionId, before, upTo }: { sessionId: string; before: number; upTo?: number }): Promise<LogWindow> {
  if (!Number.isInteger(before) || before < 0 || (upTo !== undefined && !Number.isInteger(upTo))) return NO_WINDOW
  return windowBefore(await logOf(sessions, host, sessionId), before, upTo)
}

/** What one call of a session printed: a page is not sent it until the call's row is opened. */
export async function printedBy(sessions: Pick<LocalSessions, 'log'>, host: ReadHost, { sessionId, callId }: { sessionId: string; callId: string }): Promise<CallDetail> {
  return callDetail(await logOf(sessions, host, sessionId), String(callId))
}

/** The text a session's log names `name` (`GivenItem.kept`), as it was for the session: a page asks for it as it is opened. Null when it is not kept here. */
export async function textKept(sessions: Pick<LocalSessions, 'kept'>, host: ReadHost, { sessionId, name }: { sessionId: string; name: string }): Promise<string | null> {
  return (await refOf(host, sessionId)) ? ((await sessions.kept(String(name))) ?? null) : null
}

/** What each of the named sessions of a project is doing now, by id, as its log says; one that is not working has no entry. */
export async function doingNow(sessions: Pick<LocalSessions, 'list' | 'log'>, host: ReadHost, sessionIds: string[]): Promise<Record<string, SessionDoing>> {
  const project = await host.project()
  const working = (await sessions.list(project, { ids: sessionIds }).catch(() => [])).filter(session => session.status === 'working')
  const doing = await Promise.all(
    working.map(async ({ id, agent }) => {
      const said = doingOf(await logOf(sessions, host, id))
      return said ? [[id, agent !== undefined ? { ...said, driver: agent.id } : said] as const] : []
    }),
  )
  return Object.fromEntries(doing.flat())
}

/** The folder a session's work is in while it is there: an absolute path; none for a session with none left (one that ended with nothing to keep has its checkout removed). */
export async function workFolder(sessions: Pick<LocalSessions, 'list'>, host: ReadHost, sessionId: string): Promise<string | undefined> {
  const ref = await refOf(host, sessionId)
  return ref && folderThere((await listed(sessions, ref))?.checkout)
}

/** `folder` while it is there: one being removed by a session's clean-up is none to open. */
async function folderThere(folder: string | undefined): Promise<string | undefined> {
  return folder !== undefined && (await stat(folder).then(() => true, () => false)) ? folder : undefined
}

/** One session, as its list has it; none when it is not there. */
async function listed(sessions: Pick<LocalSessions, 'list'>, { id, project }: SessionRef): Promise<SessionSummary | undefined> {
  return (await sessions.list(project, { ids: [id] }).catch(() => []))[0]
}

/** What a session's menu says of it beyond its row in a list. */
export interface SessionMenuFacts {
  /** Its agent session: its id, and its link when it has one. */
  session: SessionInfo | null
  /** The command that picks that session back up in a terminal, as its coding agent says it. */
  resumeCommand?: string
  /** It has a checkout of its own, which its menu opens. */
  ownFolder: boolean
}

/** How long a session's menu waits for its log: it opens on what the log says by then. A session just started has none for a moment, and its agent session's id and link are among its first lines. */
const MENU_WAIT_MS = 1_000

/** A session's {@link SessionMenuFacts}, for its menu on its row in the sidebar: a list is sent none of them, and its page has them already. Null for a session that is not there. */
export async function menuFactsOf(sessions: Pick<LocalSessions, 'list' | 'log'>, host: ReadHost, sessionId: string): Promise<SessionMenuFacts | null> {
  const ref = await refOf(host, sessionId)
  if (!ref) return null
  const [session, log] = await Promise.all([listed(sessions, ref), logOf(sessions, host, sessionId, MENU_WAIT_MS)])
  if (!session) return null
  const resumeCommand = session.codingAgentSession?.resume
  return { session: sessionInfo(log), ...(resumeCommand !== undefined ? { resumeCommand } : {}), ownFolder: (await folderThere(session.checkout)) !== undefined }
}
