import { useMemo, useReducer, useState } from 'react'
import type { StartedSession } from '../components/AgentHistory.js'
import { refreshPreferences } from '../lib/preferences.js'
import type { SessionsAt } from '../lib/sessions.js'
import { NO_SESSION_STARTED, type OnStarted, type LastStarted } from '../lib/started-from.js'
import type { ShownSession } from '../module/session-pages.js'
import { unpinDeleted } from '../rpc/preferences.js'
import type { Address } from './use-address.js'
import type { ShellProjects } from './use-shell-projects.js'

/** The session of the address, and the sessions this page started, went on with and deleted, before any read says so. */
export function useShellSessions({ projectId, agentId, scope, go }: Address, { labels }: ShellProjects) {
  // A just-started session: the Sessions rail shows an optimistic "starting…" row with the typed prompt
  // at once, before the session's tool writes its card, and its page says what the start said.
  const [agentStart, setAgentStart] = useState<LastStarted>(NO_SESSION_STARTED)
  // The session on the page, as its page says it is: what it said of another session is not said of this one.
  const [saidSession, setSaidSession] = useState<ShownSession | null>(null)
  const session = saidSession !== null && saidSession.projectId === projectId && saidSession.agentId === agentId ? saidSession : undefined
  const sessionShown = (shown: ShownSession) => {
    setSaidSession(shown)
    if (shown.listed) setAgentStart(prev => (prev.id === shown.agentId && !prev.listed ? { ...prev, listed: true } : prev))
  }
  // Bumped each time a new session is asked for: its page, there already, starts over.
  const [newAsked, askNew] = useReducer((asked: number) => asked + 1, 0)

  // The sessions deleted from this page: what waited on them goes the moment they are, not once
  // every module's read has let go of them (git-branches keeps what the sessions left for a few seconds).
  const [deletedSessions, setDeletedSessions] = useState<ReadonlySet<string>>(() => new Set())

  // Where the person is among the sessions, for the page's lists of them; the sidebar's column says its own (`AgentHistory`).
  const pageSessions = useMemo(
    (): SessionsAt => ({ projectId: scope, open: projectId !== null && agentId !== null ? { projectId, agentId } : null, starting: null, gone: deletedSessions, deleted: (inProject, id) => sessionDeleted(inProject, id) }),
    [projectId, agentId, scope, deletedSessions], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // An agent just started in `inProject`, which is not always the selected one: the onboarding
  // checklist starts one from the Overview, where nothing is selected (#1169).
  const agentStarted: OnStarted = (inProject, intent, startedId, picks) => {
    // Continuing the agent already on screen (#762) starts no new session: its journal goes on, nothing
    // truncates, and its row is in the rail already, so no "starting…" row comes up for it and it
    // is not named again.
    const continued = startedId === agentId && inProject === projectId
    setAgentStart(prev => ({ tick: continued ? prev.tick : prev.tick + 1, intent, id: startedId, projectId: inProject, at: Date.now(), ...(picks ? { picks } : {}) }))
    // Go to the session we just started — a real history entry, so Back returns to where you launched
    // from. Its row does not exist yet; the main pane shows it live on the strength of the id.
    go({ projectId: inProject, agentId: startedId })
  }

  // The session just started, as the sidebar's list stands in for it: none for a session goes on with (its tick is the last start's).
  const startedSession: StartedSession | null =
    agentStart.tick > 0 && agentStart.id !== null && agentStart.projectId !== null ? { tick: agentStart.tick, intent: agentStart.intent, id: agentStart.id, projectId: agentStart.projectId, projectName: labels.get(agentStart.projectId) } : null

  // A message, or an answer to its question, continued the ended session `id` of `inProject`: the same
  // session goes live again, and the page stays where it is. A send's answer can land after the person
  // opened another session (a send waits seconds while OpenAgent is slow to answer): going to the
  // session then put the page, its box included, on a session its address did not name, and their next
  // messages went to that one.
  const continued = (inProject: string, id: string, intent: string) => {
    setAgentStart(prev => ({ tick: prev.tick, intent, id, projectId: inProject, at: Date.now() }))
  }

  // A session deleted, from its page or its row in the sidebar: the lists of sessions leave its row
  // out at once (#1032, `gone`), and what waited on it goes with it, as does its pin, whoever pinned
  // it: the pins are read again then. Its own page would point at a session that no longer exists: it
  // goes to the project's launcher.
  const sessionDeleted = (inProject: string, id: string) => {
    setDeletedSessions(was => new Set([...was, id]))
    // A pin that could not be taken off is one nothing shows.
    void unpinDeleted(id).catch(() => {}).finally(refreshPreferences)
    if (inProject === projectId && id === agentId) go({ projectId, agentId: null })
  }

  // "New" in the sidebar: start a fresh session in a named project (the sidebar decides which —
  // the current one, the only one, or a picked one).
  const newAgentInProject = (id: string) => {
    go({ projectId: id, agentId: null })
    askNew()
  }

  return { session, sessionShown, agentStart, startedSession, newAsked, deletedSessions, pageSessions, agentStarted, continued, sessionDeleted, newAgentInProject }
}
