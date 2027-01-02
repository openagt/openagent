import { sessionRows } from '../rows/rows.js'
import type { SessionMeta, SessionMetaStatus } from '../rows/row.js'
import type { RpcHost } from '@openagt/ui/rpc'

/** The project the sessions with no project are listed in: ui's `NO_PROJECT`. */
export const NO_PROJECT = 'session'

/** One session of a project, as a module sees it: what a page or a card shows of a session, and no more. */
export interface ModuleSession {
  /** The session's id, the one `ModuleHost.openSession` takes. */
  id: string
  /** The session's branch, the name the agent gave its work, when its record carries one. */
  name?: string
  /** What the session was asked, as typed or as queued; absent when its record carries none. */
  ask?: string
  /** How it stands. */
  status: SessionMetaStatus
  /** ISO 8601. */
  startedAt: string
  /** ISO 8601, once it ended. */
  endedAt?: string
  /** Running, since when its agent's turn is over and it waits, idle, on commands in the background (ISO 8601): it reads "In background". */
  backgroundSince?: string
  /** Its short name, as a list of sessions shows it. */
  title?: string
  /** Whose session it is, by the email its record is kept under. */
  person?: string
  /** What it cost so far, in US dollars. */
  cost?: number
  /** The agent provider that runs it, by its id, its model, and how hard it thinks (`high`). */
  driver?: string
  model?: string
  effort?: string
  /** Its pull request, with how it stands as the git host last said (`merged`: the sidebar's merged session), once read. */
  pr?: { number: number; url: string; state?: SessionMeta['prState'] }
  /**
   * Every pull request of the session, each once, as its row in the sidebar marks them: the ones it
   * opened before, the one its record names now ({@link pr}), then its copies' of other
   * repositories (`repo`, the copy's name), each with how it stands once read. Absent with none.
   */
  prs?: { number: number; url: string; state?: SessionMeta['prState']; repo?: string }[]
  /**
   * The project the session is in, by id, when it is not the one its list was asked of: a session with
   * no project listed under a project it has a copy of (`projectsUnder`). Opened as that one's.
   */
  in?: string
}

/**
 * Which of a project's sessions a module asks for, when not all of them: a project keeps every session it
 * ever made, hundreds, and a card shows a few.
 */
export interface ModuleSessionsWanted {
  /** These sessions only, by id: the ones holding a claim. */
  ids?: string[]
}

/** A session as a module sees it. */
export function moduleSessionOf(session: SessionMeta): ModuleSession {
  return {
    id: session.id,
    status: session.status,
    startedAt: session.startedAt,
    ...(session.branch ? { name: session.branch } : {}),
    ...(session.intent ? { ask: session.intent } : {}),
    ...(session.endedAt ? { endedAt: session.endedAt } : {}),
    ...(session.backgroundSince !== undefined ? { backgroundSince: session.backgroundSince } : {}),
    ...(session.title ? { title: session.title } : {}),
    ...(session.person ? { person: session.person } : {}),
    ...(session.cost !== undefined ? { cost: session.cost } : {}),
    ...(session.driver ? { driver: session.driver } : {}),
    ...(session.model ? { model: session.model } : {}),
    ...(session.effort ? { effort: session.effort } : {}),
    ...(session.pr ? { pr: { ...session.pr, ...(session.prState ? { state: session.prState } : {}) } } : {}),
    ...prsOf(session),
    ...(session.under ? { in: NO_PROJECT } : {}),
  }
}

/** Every pull request of a session, in the order {@link ModuleSession.prs} says. */
function prsOf(session: SessionMeta): Pick<ModuleSession, 'prs'> {
  const own = session.pr
  const earlier = (session.earlierPrs ?? []).filter(pr => pr.url !== own?.url).map(({ number, url, state }) => ({ number, url, ...(state ? { state } : {}) }))
  const copies = (session.copyPrs ?? []).map(({ number, url, state, repo }) => ({ number, url, repo, ...(state ? { state } : {}) }))
  const prs = [...earlier, ...(own ? [{ number: own.number, url: own.url, ...(session.prState ? { state: session.prState } : {}) }] : []), ...copies]
  return prs.length > 0 ? { prs } : {}
}

/** The sessions a module asked for, as it sees them. */
export function moduleSessions(sessions: readonly SessionMeta[], wanted: ModuleSessionsWanted = {}): ModuleSession[] {
  const ids = wanted.ids ? new Set(wanted.ids) : undefined
  return sessions.filter(session => !ids || ids.has(session.id)).map(moduleSessionOf)
}

/**
 * The sessions of the project a call is in, or the ones with no project, that a module asks for, newest first. A
 * session with no project that has a copy of the project is the project's too, after its own.
 */
export async function sessionsHere(host: Pick<RpcHost, 'plugins' | 'projects' | 'project'>, wanted: ModuleSessionsWanted): Promise<ModuleSession[]> {
  const project = await host.project()
  if (!project) return moduleSessions(await sessionRows(host, undefined), wanted)
  const [own, others] = await Promise.all([sessionRows(host, project), sessionRows(host, undefined).catch((): SessionMeta[] => [])])
  return moduleSessions([...own, ...others.filter(session => session.under?.some(({ id }) => id === project.id))], wanted)
}
