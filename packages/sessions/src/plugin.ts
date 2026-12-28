// `@openagt/sessions/plugin`: what a plugin takes part in a session with (#3194). Types only, so a
// plugin's module loads nothing of sessions.
import type { RunContext } from '@openagt/hooks'

/**
 * What a plugin does in every session it is on for (#3220): `defineModule<SessionPlugin>({ ..., sessions: { beforeAgent } })`.
 * The plugins' functions of one name run in the distribution's order. One that throws before the agent
 * starts fails the session.
 */
export interface SessionPlugin {
  sessions: {
    /** The session works as its account, and nothing of it is made yet. */
    start?(ctx: RunContext): void | Promise<void>
    /** The agent starts next. The session's checkout is made and its skills are linked. */
    beforeAgent?(ctx: RunContext): void | Promise<void>
    /** The session is over, however it ended. Its record is saved, and its checkout reclaimed. */
    end?(ctx: RunContext): void | Promise<void>
  }
}
