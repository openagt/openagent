import { PICKED_AGENT, PICKED_PROFILE, PROFILES, profileOf, type AgentPick, type Profile, type Settings } from '@openagt/hooks'

/** What a launcher shows, and what a start uses where its options name no coding agent. */
export async function pickedAgent(settings: Settings, id?: string): Promise<AgentPick> {
  const profile = profileOf(await settings.get(PROFILES).catch((): Profile[] => []), id ?? await settings.get(PICKED_PROFILE))
  const { profile: pickedFor, ...pick } = await settings.get(PICKED_AGENT)
  const { driver, model, effort } = profile.options['agent-driver'] ?? {}
  if (driver === undefined || pickedFor === profile.id) return pick
  return { driver, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}

/** Save a launcher pick against the profile the person was using. */
export async function saveAgentPick(settings: Settings, input: AgentPick): Promise<AgentPick> {
  const { profile: _profile, ...parsed } = PICKED_AGENT.parse(input) ?? {}
  const profile = profileOf(await settings.get(PROFILES), await settings.get(PICKED_PROFILE))
  await settings.set(PICKED_AGENT, { ...parsed, profile: profile.id })
  return parsed
}
