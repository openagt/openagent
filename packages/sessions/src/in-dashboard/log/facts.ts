import type { SessionEvent } from '../../log/session-event.js'

// What a session's log says of it beside its rows (#431): the errors it hit, and its agent session.
// Read off the events alone, so a session that works and one that ended say the same.

/** One error of a session: one the agent reported through an `error` block (#1500), or one its tool wrote in the diary. */
export interface AgentError {
  /** What is wrong, in one line. */
  headline: string
  /** What it ran and what that said, when the agent wrote any. */
  detail?: string
}

/**
 * Every error of the session (#1500), oldest first — the count the dashboard shows on the session, and
 * the latest headline it shows beside it. Two sources: the `error` lines the session's tool writes in
 * the diary when the agent provider or its transport fails (the message's first line is the
 * headline, the rest the detail), and the `error` blocks of sessions recorded before OpenAgent's
 * own process stopped running agents.
 *
 * A fold over the log rather than state of its own: an error is an event that happened, so the
 * list only ever grows, and reopening a finished agent shows exactly what it showed while it ran.
 */
export function agentErrors(events: readonly SessionEvent[]): AgentError[] {
  const errors: AgentError[] = []
  for (const event of events) {
    if (event.kind === 'error') {
      errors.push({ headline: event.headline, ...(event.detail ? { detail: event.detail } : {}) })
    } else if (event.kind === 'driver' && event.event.type === 'error' && typeof event.event.message === 'string') {
      const [headline = '', ...rest] = event.event.message.trim().split('\n')
      const detail = rest.join('\n').trim()
      errors.push({ headline: headline || 'error', ...(detail ? { detail } : {}) })
    }
  }
  return errors
}

/** The wrapped agent session (#431): its id and a deep link, when one is known. */
export interface SessionInfo {
  agentProviderSessionId?: string
  agentProviderSessionLink?: string
  /**
   * The directory the agent ran in (#1195), from the opening `session` event.
   *
   * Taken from the event rather than the filesystem on purpose: an agent that finishes cleanly has
   * its copy removed (`tearDownWorktree`), so the event is the only surviving record of where
   * the session lived — and that path is exactly what its CLI's resume needs to find it again.
   */
  workspace?: string
}

/**
 * The session behind the agent (#431): the workspace from the opening `session`
 * event, then the id and any deep link from the latest `agent-provider-session`. Null before the
 * session opens. The link is what the old dashboard surfaced as "open session".
 */
export function sessionInfo(events: readonly SessionEvent[]): SessionInfo | null {
  let info: SessionInfo | null = null
  for (const event of events) {
    if (event.kind === 'session') {
      info = {
        workspace: event.workspace,
        ...(event.agentProviderSessionLink ? { agentProviderSessionLink: event.agentProviderSessionLink } : {}),
      }
    } else if (event.kind === 'agent-provider-session') {
      info = { ...(info ?? {}), agentProviderSessionId: event.agentProviderSessionId, ...(event.agentProviderSessionLink ? { agentProviderSessionLink: event.agentProviderSessionLink } : {}) }
    }
  }
  return info
}
