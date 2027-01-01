import type { InboxLine } from '@openagt/agent-driver'
import type { Plugins, ProjectRef } from '@openagt/plugins'
import { personOf, type TeamCaller } from '@openagt/team'
import { byField, byOf } from '../by.js'
import type { SessionPlugin } from '../plugin.js'
import { isSessionId } from '../record.js'
import type { SessionFacts, SessionQuestion, SessionSummary, SessionsWanted } from '../session-summary.js'
import { localHost, type LocalSessions, type SessionRef } from './host.js'

// How a module of the dashboard reaches this computer's sessions: the dashboard hands it the modules
// (`plugins`), the project and who called, and nothing of sessions.

/** The sessions opened, by the modules they were opened with. */
const opened = new WeakMap<Plugins, LocalSessions>()

/** This computer's sessions, those of every project: started, steered and read through these. Opened once for the modules of an app. */
export function sessionsOf(plugins: Plugins): LocalSessions {
  const known = opened.get(plugins)
  if (known) return known
  const open = plugins.modules.map(module => (module as Partial<SessionPlugin>).sessions?.open).find(own => own !== undefined)
  const sessions = open ? open(plugins) : localHost({ plugins })
  opened.set(plugins, sessions)
  return sessions
}

/** The call a server function answers, as the dashboard hands it over (`RpcHost`): what {@link projectSessions} reads of it. */
export interface ProjectCall {
  readonly plugins: Plugins
  /** The project the call is in; none for a session with no project. */
  project(): Promise<ProjectRef | undefined>
  /** Who called, on a computer shared by a team; none on a computer of one person. */
  readonly caller?: TeamCaller
}

/** The sessions of the project a call is in: what a server function reads of them, and says to one or writes about it for the person who called. */
export interface ProjectSessions {
  /**
   * The project's sessions, newest first: a working one as it stands now. With `wanted`, only those:
   * one session by its id is read alone. Throws where they cannot be listed, so "no sessions" is never a guess.
   */
  sessions(wanted?: SessionsWanted): Promise<SessionSummary[]>
  /** The questions one session still waits on, in the order asked: none for one waiting on none, or an id that names no session. */
  questions(id: string): Promise<SessionQuestion[]>
  /**
   * Say one line to a session: a working one takes it between two of its agent's steps, an ended one goes on
   * with it. A message or an answer is the caller's, unless it says whose it is. Throws, in words for the
   * person, where it cannot be said: a session another computer started, say.
   */
  say(id: string, line: InboxLine): Promise<void>
  /**
   * Write in a session's log what a press did to it, in words that go before "by" and who
   * (`Pushed`, `Merged into main`): the person who pressed it is the caller. Never
   * throws: a press that did what it did is not undone by a log that could not say so.
   */
  note(id: string, act: string): Promise<void>
  /**
   * Write down on a session's record what a module found out about it once it had ended, in the
   * module's own slice of its facts (`SessionFacts`): what a press did that every surface reads off the
   * record, such as the pull request it opened, or the commit a branch landed as once it is gone.
   * Throws, in words for the person, where the record cannot be written.
   */
  record(id: string, facts: SessionFacts): Promise<void>
}

/** The sessions of the project `call` is in. A string that is no session's id is never asked about, nor said anything. */
export function projectSessions(call: ProjectCall): ProjectSessions {
  const sessions = sessionsOf(call.plugins)
  const caller = call.caller && personOf(call.caller)
  const refOf = async (id: string): Promise<SessionRef> => {
    if (!isSessionId(id)) throw new Error('unknown session')
    const project = await call.project()
    return { id, ...(project ? { project } : {}) }
  }
  return {
    async sessions(wanted = {}) {
      if (wanted.ids === undefined) return sessions.list(await call.project(), wanted)
      const ids = wanted.ids.filter(isSessionId)
      return ids.length > 0 ? sessions.list(await call.project(), { ...wanted, ids }) : []
    },
    async questions(id) {
      return isSessionId(id) ? sessions.questions(await refOf(id)).catch(() => []) : []
    },
    async say(id, line) {
      const by = line.kind === 'message' || line.kind === 'answer' ? byField(byOf(line.by) ?? caller) : {}
      await sessions.steer(await refOf(id), { ...line, ...by })
    },
    async note(id, act) {
      if (!isSessionId(id) || typeof act !== 'string' || act.trim() === '') return
      try {
        await sessions.note(await refOf(id), { act, ...byField(caller) })
      } catch {
        // Unwritten: the press it says still did what it did.
      }
    },
    async record(id, facts) {
      const session = await refOf(id)
      if (typeof facts !== 'object' || facts === null || Array.isArray(facts)) throw new Error('facts are written as one slice per module')
      await sessions.record(session, facts)
    },
  }
}
