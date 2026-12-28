import type { Sessions } from './sessions.js'

/** A computer with no session: what is said to one, or written about it, goes nowhere. */
export const noSessions: Sessions = {
  steer: async () => {},
  note: async () => {},
  record: async () => {},
  list: async () => [],
  questions: async () => [],
  screen: async () => undefined,
}
