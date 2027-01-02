import { PROFILES } from './profiles-setting.js'
import type { AgentPicks, ProfileAgentOptions } from './session-options.js'
import type { Profile } from './profiles.js'
import type { Settings } from '@openagt/plugins'
import { profileOptions } from './profile-options.js'
import type { AgentProvider } from '@openagt/agent-driver'

// What the person's profiles say of their agent providers, as this package and a scheduler read it.
// The Default profile's is what every session starts with where it picks nothing (#3072).

/** The agent providers' part of the profile `id`, Default when unset: the one a session starts on, and what each starts on. */
export async function profileAgent(settings: Pick<Settings, 'get'>, id?: string): Promise<ProfileAgentOptions> {
  return profileOptions(await settings.get(PROFILES).catch((): Profile[] => []), id)['agent-driver'] ?? {}
}

/** What the Default profile has a session on the agent provider `driver` start on that no launcher starts, a scheduler's: its model, its effort and its account. */
export async function defaultsFor(settings: Pick<Settings, 'get'>, driver: string): Promise<AgentPicks> {
  return (await profileAgent(settings)).agents?.[driver] ?? {}
}

/** The account the Default profile starts sessions on, by the list it is on (`claude`, `codex`), of each of `agents` it picks one for. */
export async function defaultFirst(settings: Pick<Settings, 'get'>, agents: readonly Pick<AgentProvider, 'id' | 'accounts'>[]): Promise<Record<string, string>> {
  const picks = (await profileAgent(settings)).agents ?? {}
  return Object.fromEntries(
    agents.flatMap(({ id, accounts }) => {
      const account = picks[id]?.account
      return accounts?.list !== undefined && account !== undefined ? [[accounts.list, account]] : []
    }),
  )
}

/** The person's profiles after the account `name` of the agent provider `agent` was renamed `to`: the ones that name it still do. */
export async function renameInProfiles(settings: Settings, agent: Pick<AgentProvider, 'id' | 'accounts'>, name: string, to: string): Promise<void> {
  const list = agent.accounts?.list as 'claude' | 'codex' | 'opencode' | undefined
  if (list === undefined) return
  const saved = await settings.get(PROFILES)
  let changed = false
  const renamed = saved.map((profile): Profile => {
    const slice = profile.options['agent-driver']
    if (!slice) return profile
    const picks = slice.agents?.[agent.id]
    const first = picks?.account === name
    const named = slice[list]?.includes(name) === true
    if (!first && !named) return profile
    changed = true
    return { ...profile, options: { ...profile.options, 'agent-driver': { ...slice, ...(first ? { agents: { ...slice.agents, [agent.id]: { ...picks, account: to } } } : {}), ...(named ? { [list]: slice[list]!.map(one => (one === name ? to : one)) } : {}) } } }
  })
  if (changed) await settings.set(PROFILES, renamed)
}
