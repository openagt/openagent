import type { RunAgent } from '@openagt/agent-driver'
import { claudeCodeAgent } from '@openagt/agent-driver-claude-code'
import { codexAgent } from '@openagt/agent-driver-codex'
import { defineModule } from '@openagt/plugins'
import type { SessionPlugin } from '../plugin.js'

/** What the module works with; the real ones when absent. */
export interface SessionsDeps {
  /** The coding agents a session can be on, the first the one a session names none: Claude Code and Codex. */
  agents?: readonly RunAgent[]
}

/** sessions, the module (#2394): the coding agents a session can be on. A demo scripts them (`deps`). */
export function sessionsWith({ agents = [claudeCodeAgent(), codexAgent()] }: SessionsDeps = {}) {
  return defineModule<SessionPlugin>({ name: 'sessions', for: 'computer', sessions: { agents } })
}

const sessions = sessionsWith()

export default sessions
