// `@openagt/sessions/plugin`: what a plugin takes part in a session with (#3194). It imports nothing of
// sessions' own, so a plugin's module stays quick to load.
import { defineHook, type RunContext } from '@openagt/hooks'

/**
 * Where a plugin's step stands in a session:
 *
 * - `start`: the session works as its account, and nothing of it is made yet.
 * - `before-agent`: the agent starts next. The session's checkout is made and its skills are linked.
 * - `end`: the session is over, however it ended. Its record is saved, and its checkout reclaimed.
 */
export type SessionStepPlace = (typeof PLACES)[number]

const PLACES = ['start', 'before-agent', 'end'] as const

/** What a plugin does in a session. Steps at the same place run in the distribution's order. */
export interface SessionStep {
  at: SessionStepPlace
  /** What it does, in a few words, for the session's log and its errors: "ask the person". */
  name: string
  run(ctx: RunContext): void | Promise<void>
}

/** A step of every session the plugin is on for: an entry of its module's `adds`. One that throws before the agent starts fails the session. */
export const sessionStep = defineHook<SessionStep>('session step', {
  inRuns: true,
  check({ at, name }) {
    if (!PLACES.includes(at)) throw new Error(`The step "${name}" stands at no place of a session: ${PLACES.join(', ')}`)
  },
})
