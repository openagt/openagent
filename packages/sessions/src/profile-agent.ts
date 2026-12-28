import { PROFILES, profileOptions, type AgentDriverOptions, type Profile, type Settings } from '@openagt/hooks'
import type { RunAgent } from '@openagt/agent-driver'

// What the person's profiles say of their coding agents, as this package and a scheduler read it.
// The Default profile's is what every session starts with where it picks nothing (#3072).

/** The coding agent a session on the profile `id` starts on, Default when unset, with its model, effort, context and account. */
export async function profileAgent(settings: Pick<Settings, 'get'>, id?: string): Promise<AgentDriverOptions> {
  return profileOptions(await settings.get(PROFILES).catch((): Profile[] => []), id)['agent-driver'] ?? {}
}

/**
 * What the Default profile gives a run on the coding agent `driver` that no launcher starts, a
 * scheduler's: its model, its effort and the account it starts on; nothing where that profile is on
 * another agent.
 */
export async function defaultsFor(settings: Pick<Settings, 'get'>, driver: string): Promise<Pick<AgentDriverOptions, 'model' | 'effort' | 'account'>> {
  const { driver: on, model, effort, account } = await profileAgent(settings)
  if (on !== driver) return {}
  return { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}), ...(account !== undefined ? { account } : {}) }
}

/** The account the Default profile starts sessions on, by the list it is on (`claude`, `codex`): the one of its coding agent among `agents`. */
export async function defaultFirst(settings: Pick<Settings, 'get'>, agents: readonly Pick<RunAgent, 'id' | 'accounts'>[]): Promise<Record<string, string>> {
  const { driver, account } = await profileAgent(settings)
  const list = agents.find(agent => agent.id === driver)?.accounts?.list
  return list !== undefined && account !== undefined ? { [list]: account } : {}
}

/** The person's profiles after the account `name` of the coding agent `agent` was renamed `to`: the ones that name it still do. */
export async function renameInProfiles(settings: Settings, agent: Pick<RunAgent, 'id' | 'accounts'>, name: string, to: string): Promise<void> {
  const list = agent.accounts?.list as 'claude' | 'codex' | undefined
  if (list === undefined) return
  const saved = await settings.get(PROFILES)
  let changed = false
  const renamed = saved.map((profile): Profile => {
    const slice = profile.options['agent-driver']
    if (!slice) return profile
    const first = slice.driver === agent.id && slice.account === name
    const named = slice[list]?.includes(name) === true
    if (!first && !named) return profile
    changed = true
    return { ...profile, options: { ...profile.options, 'agent-driver': { ...slice, ...(first ? { account: to } : {}), ...(named ? { [list]: slice[list]!.map(one => (one === name ? to : one)) } : {}) } } }
  })
  if (changed) await settings.set(PROFILES, renamed)
}
