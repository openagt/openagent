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
  /** How many of the newest sessions were read; Infinity once none older is left. Those at work and the pinned ones are there past it. */
  reach: number
  /** Ask for the newest `count` sessions, as a list is scrolled: what was read stays until they are in. 0 asks for none past the shell's own. */
  readTo(count: number): void
}

/** Provided by the shell around the page, and around the sidebar's list, whose project may be another while its column is out over the page. */
export const SessionsContext = createContext<SessionsRead>({ projectId: null, sessions: [], state: 'unknown', reach: 0, readTo: () => {} })

/** The sessions of the page, or of the sidebar's column, this is drawn in. */
export function useSessions(): SessionsRead {
  return useContext(SessionsContext)
}

/** A project's own list of runs as sessions: one listed under the project, having a copy of it, is no project's. */
export function sessionsOf(projectId: string, projectName: string, agents: readonly AgentMeta[]): ListedSession[] {
  return agents.map(agent => (agent.under ? { projectId: SESSIONS_ID, projectName: '', agent } : { projectId, projectName, agent }))
}
