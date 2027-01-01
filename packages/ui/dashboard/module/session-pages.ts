import type { ComponentType } from 'react'
import type { ProjectSummary } from '../../src/index.js'
import type { OnStarted, LastStarted } from '../lib/started-from.js'

// The place `ui.sessions`: what the module with the pages of sessions (`@openagt/sessions`) gives the
// dashboard to draw, and what the dashboard's shell gives each of them.

/** What the module with the pages of sessions fills: the shell draws them, the first module of this computer's that has them. */
export interface UiSessions {
  /** A project's "New agent session" page, and one session's own page, each with what stands beside it. */
  Pages: ComponentType<UiSessionPagesProps>
  /** The Overview's box that starts a session. */
  OverviewStart: ComponentType<UiOverviewStartProps>
  /** Start a session in a project, or in none (`SESSIONS_ID`), for a module that asks the dashboard to (`ModuleHost.startSession`): its id, or why there is none. With `ownBranch`, on a branch of its own, whatever the project's settings say. */
  start(projectId: string, start: { prompt: string; title?: string; ownBranch?: boolean }): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }>
  /** Stop a session, as its page's own Stop does, for a module that asks the dashboard to (`ModuleHost.stopSession`): done, or why not. */
  stop(projectId: string, sessionId: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** Open a pane beside a session's chat, by its name (`<package>/<id>`), for a module that asks the dashboard to (`ModuleHost.openPane`): its tab opened and shown, the side panel open. */
  openPane(projectId: string, sessionId: string, pane: string): void
}

export interface UiSessionPagesProps {
  /** The project, or `SESSIONS_ID` for a session with none. */
  projectId: string
  /** The session shown; none on the "New agent session" page. */
  sessionId: string | null
  project: ProjectSummary | undefined
  /** The project's name as it is listed; none for a session with no project. */
  projectName: string | null
  projects: ProjectSummary[]
  /** The session this browser tab started last. */
  started: LastStarted
  /** Bumped each time a new session is asked for: what was picked on the page for the last one goes. */
  asked: number
  onStarted: OnStarted
  /** A message, or an answer to its question, continued the ended session `sessionId`. */
  onContinued: (projectId: string, sessionId: string, intent: string) => void
  onDeleted: (projectId: string, sessionId: string) => void
  onShown: (session: ShownSession) => void
  /** Open the "New agent session" page of a project, or of none (`SESSIONS_ID`). */
  onNew: (projectId: string) => void
  /** Where `onNew` goes for this page's project: a link's address. */
  newHref: string
  /** A phone's back arrow in a session's top bar: to the page shown before. */
  onBack: () => void
}

/** What a session's page tells the shell of the session it shows, for the tab's name and what stands around the page. */
export interface ShownSession {
  projectId: string
  sessionId: string
  /** What the session is called, in its heading and in the tab; none while its name is on its way. */
  label: string | undefined
  /** A read has the session. */
  listed: boolean
  /** The session is not there: it was deleted, or never was on this computer. */
  gone: boolean
}

export interface UiOverviewStartProps {
  /** The picked project, or `SESSIONS_ID`: the session starts in none. */
  projectId: string
  projectName: string | null
  onStarted: OnStarted
  /** Another project, or no project (`SESSIONS_ID`), was picked for the session: the Overview shows that project's. */
  onPickProject: (projectId: string) => void
}
