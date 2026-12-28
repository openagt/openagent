// `@openagt/sessions/plugin`: what a plugin takes part in a session with (#3194). Types only, so a
// plugin's module loads nothing of sessions.
import type { RunAgent } from '@openagt/agent-driver'
import type { RunContext } from '@openagt/hooks'

/**
 * What a plugin gives sessions, and what it does in every one it is on for (#3220): `defineModule<SessionPlugin>({ ..., sessions: { beforeAgent } })`.
 * The plugins' functions of one name run in the distribution's order. One that throws before the agent
 * starts fails the session.
 */
export interface SessionPlugin {
  sessions: {
    /**
     * Coding agents a session can be on, beside Claude Code and Codex, which sessions brings itself. A session
     * that names none is on the distribution's first; a second agent of an id is left out.
     */
    agents?: readonly RunAgent[]
    /** The session works as its account, and nothing of it is made yet. */
    start?(ctx: RunContext): void | Promise<void>
    /** The agent starts next. The session's checkout is made and its skills are linked. */
    beforeAgent?(ctx: RunContext): void | Promise<void>
    /** The session is over, however it ended. Its record is saved, and its checkout reclaimed. */
    end?(ctx: RunContext): void | Promise<void>
  }
}
