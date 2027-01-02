import type { AgentDriverOptions, AgentPicks, ProfileAgentOptions } from './session-options.js'

// The agent provider a session is on, by its own picks over its profile's, and its profile's over Default's.
// Node-free: the box that starts a session shows it.

/** One agent provider's picks over the ones under them, field by field, but the effort of another model. */
function picksOver<T extends AgentPicks>(own: T, under: AgentPicks): T & AgentPicks {
  const { effort, ...rest } = under
  return { ...rest, ...(effort !== undefined && own.model === undefined ? { effort } : {}), ...own }
}

/** A profile's agent provider options over Default's: each agent's picks over the same agent's, the rest field by field. */
export function profileAgentOver(own: ProfileAgentOptions, under: ProfileAgentOptions): ProfileAgentOptions {
  const agents = { ...under.agents }
  for (const [driver, picks] of Object.entries(own.agents ?? {})) agents[driver] = picksOver(picks, agents[driver] ?? {})
  return { ...under, ...own, ...(Object.keys(agents).length > 0 ? { agents } : {}) }
}

/**
 * A session's agent provider options over its profile's: on the agent the session names, else the
 * profile's, else `first`, with what the profile has that agent start on where the session does not say.
 */
export function agentOver(own: AgentDriverOptions, profile: ProfileAgentOptions, first?: string): AgentDriverOptions {
  const { agents, ...rest } = profile
  const driver = own.driver ?? profile.driver ?? first
  return { ...rest, ...picksOver(own, (driver !== undefined ? agents?.[driver] : undefined) ?? {}), ...(driver !== undefined ? { driver } : {}) }
}
