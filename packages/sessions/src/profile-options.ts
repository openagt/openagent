import { profileOf, type AgentDriverOptions, type AgentPicks, type Profile, type ProfileAgentOptions, type ProfileOptions } from '@openagt/hooks'

// What a session starts with: its own options over its profile's, and its profile's over Default's.
// Node-free: the box that starts a session shows it.

/** One coding agent's picks over the ones under them, field by field, but the effort of another model. */
function picksOver<T extends AgentPicks>(own: T, under: AgentPicks): T & AgentPicks {
  const { effort, ...rest } = under
  return { ...rest, ...(effort !== undefined && own.model === undefined ? { effort } : {}), ...own }
}

/** A profile's coding agent options over Default's: each agent's picks over the same agent's, the rest field by field. */
export function profileAgentOver(own: ProfileAgentOptions, under: ProfileAgentOptions): ProfileAgentOptions {
  const agents = { ...under.agents }
  for (const [driver, picks] of Object.entries(own.agents ?? {})) agents[driver] = picksOver(picks, agents[driver] ?? {})
  return { ...under, ...own, ...(Object.keys(agents).length > 0 ? { agents } : {}) }
}

/**
 * A session's coding agent options over its profile's: on the agent the session names, else the
 * profile's, else `first`, with what the profile has that agent start on where the session does not say.
 */
export function agentOver(own: AgentDriverOptions, profile: ProfileAgentOptions, first?: string): AgentDriverOptions {
  const { agents, ...rest } = profile
  const driver = own.driver ?? profile.driver ?? first
  return { ...rest, ...picksOver(own, (driver !== undefined ? agents?.[driver] : undefined) ?? {}), ...(driver !== undefined ? { driver } : {}) }
}

/**
 * What a session on the profile `id` starts with, among `saved`: the profile's options, and
 * Default's for what it leaves unset, field by field within a module's slice, and
 * within what each coding agent starts on ({@link profileAgentOver}).
 */
export function profileOptions(saved: readonly Profile[], id: string | undefined): ProfileOptions {
  const base = profileOf(saved, undefined).options
  const own = profileOf(saved, id).options
  if (own === base) return base
  const merged: Record<string, unknown> = { ...base, ...own }
  for (const [module, slice] of Object.entries(base)) {
    const over: unknown = (own as Record<string, unknown>)[module]
    if (isMap(slice) && isMap(over)) merged[module] = module === 'agent-driver' ? profileAgentOver(over, slice) : { ...slice, ...over }
  }
  return merged as ProfileOptions
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
