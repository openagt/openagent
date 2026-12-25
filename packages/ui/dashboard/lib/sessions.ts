import { createContext, useContext } from 'react'
import type { AgentMeta, RecentAgent } from '../../src/index.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import type { ReadState } from './use-async.js'

/** A session as a list of them has it: its run, and the project it is in; one with no project is in `NO_PROJECT`, with no name. */
export type ListedSession = RecentAgent

/**
 * The sessions of the project picked, or of every project and those with no project, as the shell
 * read them: the one list the sidebar's Log and the Logs page both draw, and the shell opens a
 * session's page by.
 */
export interface SessionsRead {
  /** The one project whose sessions these are; null for every project's. */
  projectId: string | null
  /** The sessions, in no order a list may count on. */
  sessions: readonly ListedSession[]
  state: ReadState
  /** How many of the sessions last prompted were read; Infinity once none older is left. Those at work, those that wait on the person and the pinned ones are there past it. */
  reach: number
  /** Ask for the `count` sessions last prompted, as a list is scrolled: what was read stays until they are in. 0 asks for none past the shell's own. */
  readTo(count: number): void
  /** The session whose page is shown, with the project it is in; null on any other page. */
  open: { projectId: string; agentId: string } | null
  /** In the sidebar, the session just started, until its own row is in the list: what it was asked, the project it is in by its name, and whether its page is the one shown. */
  starting: { projectId: string; agentId: string; intent: string; projectName?: string; open: boolean } | null
  /** Say that a session was deleted, once it is: every list leaves it out at once, and its page is left. */
  deleted(projectId: string, agentId: string): void
}

/** The sessions of the sidebar's column as the shell read them: which is open, and the one just started, the sidebar says itself. */
export type ColumnSessions = Omit<SessionsRead, 'open' | 'starting'>

/** Provided by the shell around the page, and around the sidebar's parts, whose project may be another while its column is out over the page. */
export const SessionsContext = createContext<SessionsRead>({ projectId: null, sessions: [], state: 'unknown', reach: 0, readTo: () => {}, open: null, starting: null, deleted: () => {} })

/** The sessions of the page, or of the sidebar's column, this is drawn in. */
export function useSessions(): SessionsRead {
  return useContext(SessionsContext)
}

/** A project's own list of runs as sessions: one listed under the project, having a copy of it, is no project's. */
export function sessionsOf(projectId: string, projectName: string, agents: readonly AgentMeta[]): ListedSession[] {
  return agents.map(agent => (agent.under ? { projectId: SESSIONS_ID, projectName: '', agent } : { projectId, projectName, agent }))
}
