import { createContext, useContext } from 'react'

/**
 * Where the person is among the sessions, for a list of them: the project whose sessions the page,
 * or the sidebar's column, shows, the session open, the one this page just started and the ones
 * it deleted. The list reads the sessions itself.
 */
export interface SessionsAt {
  /** The one project whose sessions are shown; null for every project's, and those with none. */
  projectId: string | null
  /** The session whose page is shown, with the project it is in; null on any other page. */
  open: { projectId: string; sessionId: string } | null
  /** In the sidebar, the session just started, for a moment: what it was asked, the project it is in by its name, and whether its page is the one shown. A list shows it until its own row is in. */
  starting: { projectId: string; sessionId: string; intent: string; projectName?: string; open: boolean } | null
  /** The sessions deleted on this page, by id: a list read before still has them. */
  gone: ReadonlySet<string>
  /** Say that a session was deleted, once it is: every list leaves it out at once, and its page is left. */
  deleted(projectId: string, sessionId: string): void
}

/** Provided by the shell around the page, and around the sidebar's parts, whose project may be another while its column is out over the page. */
export const SessionsContext = createContext<SessionsAt>({ projectId: null, open: null, starting: null, gone: new Set(), deleted: () => {} })

/** Where the person is among the sessions of the page, or of the sidebar's column, this is drawn in. */
export function useSessionsAt(): SessionsAt {
  return useContext(SessionsContext)
}
